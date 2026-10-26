import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { normaliseAuditUrl, parsePage, siteHost } from "@/lib/business-audit/parse";

const html = readFileSync("tests/fixtures/business-audit/pages/lumen-home.html", "utf8");

test("parsePage reads title, description, h1, links, script hosts, forms, tel and sms links, and LocalBusiness data", () => {
  const page = parsePage("https://lumen.example/", html);
  expect(page.url).toBe("https://lumen.example/");
  expect(page.title).toBe("Lumen Aesthetics | Med Spa in Austin");
  expect(page.description).toBe("Injectables, facials and laser treatments in Austin, TX.");
  expect(page.robots_meta).toBe("index, follow");
  expect(page.h1).toEqual(["Glow with confidence", "Second heading"]);
  // resolved against the page, fragment dropped; tel, sms, mailto and javascript are not links
  expect(page.links).toEqual([
    { href: "https://lumen.example/", text: "Home" },
    { href: "https://lumen.example/services/botox", text: "Botox" },
    { href: "https://lumen.example/pricing", text: "Prices" },
    { href: "https://lumen.example/book-online", text: "Book now" },
    { href: "https://www.instagram.com/lumen.example/", text: "Instagram" },
  ]);
  expect(page.tel).toEqual(["+1-512-555-0142"]);
  expect(page.sms).toEqual(["+15125550142"]);
  expect(page.script_hosts).toEqual(["www.googletagmanager.com", "lumen.example"]);
  expect(page.iframe_hosts).toEqual(["maps.google.com"]);
  expect(page.forms).toBe(1);
  expect(page.json_ld_types).toEqual(["WebSite", "MedicalBusiness", "HealthAndBeautyBusiness"]);
  expect(page.local_business).toEqual({ name: true, address: true, phone: false });
});

test("the text is what a visitor sees: no head, script, style, noscript or template, spaces collapsed", () => {
  const { text } = parsePage("https://lumen.example/", html);
  expect(text).toContain("Glow with confidence");
  expect(text).toContain("Board-certified nurse injectors. Same-week appointments.");
  for (const hidden of ["not visible text", "display: none", "Turn on scripts", "template text", "Med Spa in Austin"]) expect(text).not.toContain(hidden);
  expect(text).not.toMatch(/\s{2}/);
});

// Task R6a-4: the addresses a page holds outside its text, for the finder: mailto links (before any "?") and Cloudflare-protected ones, still
// encoded (the link's fragment, or a data-cfemail attribute)
test("parsePage keeps mailto addresses and Cloudflare-protected ones apart from the links", () => {
  const page = parsePage("https://harbor-air.example/contact", `<a href="mailto:Office%40Harbor-Air.example?subject=Hi">Email</a>
    <a href="/cdn-cgi/l/email-protection#5a353c">[email protected]</a><span class="__cf_email__" data-cfemail="23474a">[email protected]</span>
    <a href="mailto:">empty</a>`);
  expect(page.mailto).toEqual(["Office@Harbor-Air.example"]);
  expect(page.cf_emails).toEqual(["5a353c", "23474a"]);
  expect(parsePage("https://lumen.example/", html)).toMatchObject({ mailto: ["hello@lumen.example"], cf_emails: [] });
});

test("the text is capped at 200 KB, and a page with nothing in it reads as empty", () => {
  const long = parsePage("https://lumen.example/", `<p>${"word ".repeat(100_000)}</p>`);
  expect(long.text.length).toBeLessThanOrEqual(200 * 1024);
  expect(parsePage("https://lumen.example/", "")).toMatchObject({ title: null, description: null, h1: [], links: [], forms: 0, json_ld_types: [], local_business: null, text: "" });
});

test("a LocalBusiness subtype with name, address and phone is local data", () => {
  const ld = `<script type="application/ld+json">[{"@type": "Plumber", "name": "Pipe Co", "address": "1 Main St", "telephone": "+15125550100"}]</script>`;
  expect(parsePage("https://pipe.example/", ld).local_business).toEqual({ name: true, address: true, phone: true });
  expect(parsePage("https://pipe.example/", `<script type="application/ld+json">{"@type": "Organization", "name": "X"}</script>`).local_business).toBeNull();
});

test.each([
  ["lumen.example", "https://lumen.example/"],
  ["HTTP://Lumen.Example/a?b=1#c", "http://lumen.example/a"],
  ["  https://www.lumen.example/services/  ", "https://www.lumen.example/services/"],
  ["ftp://x", null],
  ["javascript:alert(1)", null],
  ["https://user:pass@lumen.example/", null],
  ["", null],
])("normaliseAuditUrl(%j) is %j", (input, expected) => {
  expect(normaliseAuditUrl(input)).toBe(expected);
});

test("siteHost drops www. so a site's two names are one site", () => {
  expect(siteHost("https://www.lumen.example/a")).toBe("lumen.example");
  expect(siteHost("http://lumen.example/")).toBe("lumen.example");
  expect(siteHost("https://book.lumen.example/")).toBe("book.lumen.example");
});

// Review M3: a hostile or broken JSON-LD block reads as no data; it never fails the page.
test("deeply nested JSON-LD arrays or @graph chains read as no data instead of throwing", () => {
  const deepArrays = `<script type="application/ld+json">${"[".repeat(200_000)}${"]".repeat(200_000)}</script><p>still read</p>`;
  expect(() => parsePage("https://lumen.example/", deepArrays)).not.toThrow();
  expect(parsePage("https://lumen.example/", deepArrays)).toMatchObject({ local_business: null, text: "still read" });
  let graph = `{"@type": "Plumber", "name": "Deep", "address": "x", "telephone": "y"}`;
  for (let i = 0; i < 20_000; i++) graph = `{"@graph": [${graph}]}`;
  expect(() => parsePage("https://lumen.example/", `<script type="application/ld+json">${graph}</script>`)).not.toThrow();
});

// Review M4: Google reads microdata and full schema.org addresses as types too.
test("LocalBusiness in microdata, or as a full schema.org address in JSON-LD, is local data", () => {
  const micro = `<div itemscope itemtype="https://schema.org/LocalBusiness"><span itemprop="name">Lumen</span>
    <div itemprop="address" itemscope itemtype="https://schema.org/PostalAddress"><span itemprop="streetAddress">1 Main St</span></div>
    <span itemprop="telephone">+1 512 555 0142</span></div>`;
  expect(parsePage("https://lumen.example/", micro).local_business).toEqual({ name: true, address: true, phone: true });
  const iri = `<script type="application/ld+json">{"@type": "https://schema.org/MedicalBusiness", "name": "Lumen", "address": "1 Main St", "telephone": "+15125550142"}</script>`;
  const page = parsePage("https://lumen.example/", iri);
  expect(page.local_business).toEqual({ name: true, address: true, phone: true });
  expect(page.json_ld_types).toEqual(["MedicalBusiness"]);
  expect(parsePage("https://lumen.example/", `<div itemscope itemtype="http://schema.org/Person"><span itemprop="name">Jane</span></div>`).local_business).toBeNull();
});
