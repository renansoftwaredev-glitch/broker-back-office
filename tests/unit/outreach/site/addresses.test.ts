// Task R6a-4 (spec pipeline step 8, feasibility §6 items 4-6): the addresses a site publishes, read from parsed pages (no fetch here).
import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { parsePage } from "@/lib/business-audit/parse";
import { findAddresses, normaliseAddress } from "@/lib/outreach/site/addresses";

const fixture = (name: string) => readFileSync(`tests/fixtures/outreach/sites/${name}.html`, "utf8");
const pairs = JSON.parse(readFileSync("tests/fixtures/outreach/addresses.json", "utf8")) as { input: string; canonical: string | null }[];

test("normaliseAddress is private.email_canonical's form on every addresses.json pair (EN428 C9)", () => {
  for (const { input, canonical } of pairs) expect(normaliseAddress(input), JSON.stringify(input)).toBe(canonical);
  expect(normaliseAddress("Joe+quotes@Acme-Plumbing.COM.")).toBe("joe+quotes@acme-plumbing.com");
});

test("a Cloudflare-protected address is decoded", () => {
  const pageWithCloudflareEmail = parsePage("https://harbor-air.example/contact", fixture("cloudflare"));
  expect(findAddresses([pageWithCloudflareEmail]).addresses[0]!.address).toBe("office@harbor-air.example");
});

test("mailto, Cloudflare and visible-text addresses, in that order; scripts, styles, refused prefixes and placeholders left out", () => {
  const url = "https://harbor-air.example/contact-us";
  const { addresses } = findAddresses([parsePage(url, fixture("harbor-air-contact"))]);
  expect(addresses).toEqual([
    { address: "service@harbor-air.example", domain: "harbor-air.example", freeMail: false, role: true, personal: false, page: url },
    { address: "dispatch@harbor-air.example", domain: "harbor-air.example", freeMail: false, role: true, personal: false, page: url },
    { address: "joe.harbor@gmail.com", domain: "gmail.com", freeMail: true, role: false, personal: true, page: url }, // free-mail is accepted
    { address: "billing@harbor-group.example", domain: "harbor-group.example", freeMail: false, role: true, personal: false, page: url }, // a sister domain too
  ]);
});

test("an address seen on two pages is listed once, with the first page", () => {
  const home = parsePage("https://harbor-air.example/", "<p>Write to office@harbor-air.example</p>");
  const contact = parsePage("https://harbor-air.example/contact", `<a href="mailto:OFFICE@harbor-air.example">office@harbor-air.example</a>`);
  expect(findAddresses([home, contact]).addresses).toEqual([
    { address: "office@harbor-air.example", domain: "harbor-air.example", freeMail: false, role: true, personal: false, page: "https://harbor-air.example/" },
  ]);
});

test("refused: no-reply and system prefixes, disposable domains, placeholders, malformed addresses and image names", () => {
  const text = ["noreply@harbor-air.example", "no-reply@harbor-air.example", "donotreply@harbor-air.example", "postmaster@harbor-air.example",
    "abuse@harbor-air.example", "mailer-daemon@harbor-air.example", "noreply-billing@harbor-air.example", "office@mailinator.com",
    "name@domain.com", "you@yourdomain.com", "logo@2x.png", "office@harbor-air"].join(" , ");
  const page = parsePage("https://harbor-air.example/", `<p>${text}</p><a href="mailto:bad@@x">bad</a><a href="mailto:a@harbor-air.example,b@harbor-air.example">two</a>`);
  expect(findAddresses([page]).addresses.map((a) => a.address)).toEqual(["a@harbor-air.example", "b@harbor-air.example"]);
});

test("role words are role; a name-like address is personal; one built from the business's name or trade is neither", () => {
  const page = parsePage("https://acme-plumbing.example/", `<p>info@acme-plumbing.example jsmith@acme-plumbing.example acmeplumbing@gmail.com
    tampaplumber@yahoo.com joe+quotes@acme-plumbing.example customer.service@acme-plumbing.example</p>`);
  expect(findAddresses([page]).addresses.map(({ address, role, personal }) => [address, role, personal])).toEqual([
    ["info@acme-plumbing.example", true, false],
    ["jsmith@acme-plumbing.example", false, true],
    ["acmeplumbing@gmail.com", false, false],
    ["tampaplumber@yahoo.com", false, false],
    ["joe+quotes@acme-plumbing.example", false, true],
    ["customer.service@acme-plumbing.example", true, false],
  ]);
});

test("the notice is read from every page: the privacy page's email notice refuses; the CCPA link alone is no notice", () => {
  const home = parsePage("https://harbor-air.example/", fixture("harbor-air-home"));
  const privacy = parsePage("https://harbor-air.example/privacy-policy", fixture("harbor-air-privacy"));
  const sms = parsePage("https://harbor-air.example/privacy", fixture("privacy-sms"));
  expect(findAddresses([home]).notice).toBeNull();
  expect(findAddresses([home, sms]).notice).toBe("sms_only");
  expect(findAddresses([home, sms, privacy]).notice).toBe("email");
});
