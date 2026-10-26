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
    hvacdept@acme-plumbing.example joe+quotes@acme-plumbing.example customer.service@acme-plumbing.example</p>`);
  expect(findAddresses([page]).addresses.map(({ address, role, personal }) => [address, role, personal])).toEqual([
    ["info@acme-plumbing.example", true, false],
    ["jsmith@acme-plumbing.example", false, true],
    ["acmeplumbing@gmail.com", false, false],
    ["hvacdept@acme-plumbing.example", false, false],
    ["joe+quotes@acme-plumbing.example", false, true],
    ["customer.service@acme-plumbing.example", true, false],
  ]);
});

// Fix round 1 (review I2): on a free-mail domain only the site's whole name makes an address the business's; a common first name makes any
// address personal-looking, trade word or not
test("a free-mail address with a trade word, or any address with a common first name, is personal", () => {
  const page = parsePage("https://acme-plumbing.example/", `<p>mike.hvac@gmail.com joe.plumber@yahoo.com tampaplumber@yahoo.com mikehvac@gmail.com
    dave.hvac@acme-plumbing.example maria@acme-plumbing.example</p>`);
  expect(findAddresses([page]).addresses.map(({ address, personal }) => [address, personal])).toEqual([
    ["mike.hvac@gmail.com", true],
    ["joe.plumber@yahoo.com", true],
    ["tampaplumber@yahoo.com", true],
    ["mikehvac@gmail.com", true],
    ["dave.hvac@acme-plumbing.example", true],
    ["maria@acme-plumbing.example", true],
  ]);
});

// review m2: a quote or dot at either end of the local part is not part of the address
test("an address starts and ends with a letter or digit", () => {
  const page = parsePage("https://harbor-air.example/", `<p>Email us at 'info@harbor-air.example' or .joe@harbor-air.example or sales.@harbor-air.example</p>`);
  expect(findAddresses([page]).addresses.map((a) => a.address)).toEqual(["info@harbor-air.example", "joe@harbor-air.example"]); // "sales.@" is malformed: none
});

// review I1: a policy hosted on another domain is read for its notice; its own addresses are the host's, never the business's
test("addresses come only from pages on the home page's domain; every page's notice counts", () => {
  const home = parsePage("https://harbor-air.example/", "<p>office@harbor-air.example</p>");
  const hosted = parsePage("https://policies.example/harbor/privacy", "<p>Questions: privacy@policies.example. We will never sell your email address.</p>");
  expect(findAddresses([home, hosted])).toEqual({
    addresses: [{ address: "office@harbor-air.example", domain: "harbor-air.example", freeMail: false, role: true, personal: false, page: "https://harbor-air.example/" }],
    notice: "email",
  });
});

test("the notice is read from every page: the privacy page's email notice refuses; the CCPA link alone is no notice", () => {
  const home = parsePage("https://harbor-air.example/", fixture("harbor-air-home"));
  const privacy = parsePage("https://harbor-air.example/privacy-policy", fixture("harbor-air-privacy"));
  const sms = parsePage("https://harbor-air.example/privacy", fixture("privacy-sms"));
  expect(findAddresses([home]).notice).toBeNull();
  expect(findAddresses([home, sms]).notice).toBe("sms_only");
  expect(findAddresses([home, sms, privacy]).notice).toBe("email");
  expect(findAddresses([home, privacy, sms]).notice).toBe("email"); // review m1: an email notice wins in any page order
});
