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
