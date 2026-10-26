// Task R6a-4 (spec pipeline step 8): the finder reads the home page, up to five contact, about, booking or request pages of the same site, and
// the first privacy-policy link, every one through the reader.
import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { readSitePages } from "@/lib/outreach/site/read";
import { fakeReader } from "./fake-reader";

const fixture = (name: string) => readFileSync(`tests/fixtures/outreach/sites/${name}.html`, "utf8");
const S = "https://harbor-air.example";

test("home, then the five best contact, about, booking or request pages, then the privacy page", async () => {
  const reader = fakeReader({
    [`${S}/`]: { html: fixture("harbor-air-home") },
    [`${S}/contact-us`]: { html: fixture("harbor-air-contact") },
    [`${S}/about`]: { html: fixture("harbor-air-about") },
    [`${S}/book-online`]: { html: fixture("harbor-air-book") },
    [`${S}/schedule`]: { html: fixture("harbor-air-book"), final: `${S}/book-online` }, // the same page again: read once
    [`${S}/request-service`]: { status: 404 },
    [`${S}/privacy-policy`]: { html: fixture("harbor-air-privacy") },
  });
  const pages = await readSitePages("harbor-air.example", reader);
  // never the blog, services, Facebook, the footer link with a query, the "Do Not Sell" page or the sixth candidate (free-estimate)
  expect(reader.asked).toEqual([`${S}/`, `${S}/contact-us`, `${S}/about`, `${S}/book-online`, `${S}/schedule`, `${S}/request-service`, `${S}/privacy-policy`]);
  expect(pages.map((p) => p.url)).toEqual([`${S}/`, `${S}/contact-us`, `${S}/about`, `${S}/book-online`, `${S}/privacy-policy`]);
});

// fix round 1 (review I1): the best privacy link of the pages read, not the first: a policy, notice or statement beats choices, opt-out, cookie
// or "do not sell" pages, and a policy hosted on another domain is read too (through the same reader)
test("the best privacy link is read: a page read later can hold it", async () => {
  const reader = fakeReader({
    [`${S}/`]: { html: `<a href="https://policies.example/harbor/privacy">Privacy</a><a href="/contact">Contact</a>` },
    [`${S}/contact`]: { html: `<a href="/legal/privacy-notice">Our privacy notice</a>` },
    [`${S}/legal/privacy-notice`]: { html: "<p>Notice</p>" },
  });
  const pages = await readSitePages(`${S}/`, reader);
  expect(reader.asked).toEqual([`${S}/`, `${S}/contact`, `${S}/legal/privacy-notice`]);
  expect(pages).toHaveLength(3);
});

test("a privacy policy beats privacy choices and do-not-sell links", async () => {
  const reader = fakeReader({
    [`${S}/`]: { html: `<a href="/privacy-choices">Your Privacy Choices</a><a href="/ccpa-privacy">Do not sell (privacy)</a><a href="/privacy-policy">Privacy Policy</a>` },
    [`${S}/privacy-policy`]: { html: "<p>We will never sell your email address.</p>" },
  });
  const pages = await readSitePages(`${S}/`, reader);
  expect(reader.asked).toEqual([`${S}/`, `${S}/privacy-policy`]);
  expect(pages.map((p) => p.url)).toEqual([`${S}/`, `${S}/privacy-policy`]);
});

test("a privacy policy hosted on another domain is read through the reader", async () => {
  const hosted = "https://www.iubenda.com/privacy-policy/123";
  const reader = fakeReader({
    [`${S}/`]: { html: `<a href="${hosted}">Privacy Policy</a>` },
    [hosted]: { html: "<p>We will never sell your email address.</p>" },
  });
  const pages = await readSitePages(`${S}/`, reader);
  expect(reader.asked).toEqual([`${S}/`, hosted]);
  expect(pages.map((p) => p.url)).toEqual([`${S}/`, hosted]);
});

// review m3: Cloudflare's own email-protection page is not a contact page
test("a Cloudflare email-protection link is not read", async () => {
  const reader = fakeReader({ [`${S}/`]: { html: `<a href="/cdn-cgi/l/email-protection#5a35">Contact us by email</a><a href="/contact">Contact</a>` } });
  await readSitePages(`${S}/`, reader);
  expect(reader.asked).toEqual([`${S}/`, `${S}/contact`]);
});

test("a home page that does not answer with HTML is all there is: nothing else is asked", async () => {
  const reader = fakeReader({ [`${S}/`]: { status: 403, html: "<p>Forbidden</p>" } });
  expect(await readSitePages(`${S}/`, reader)).toEqual([]);
  expect(reader.asked).toEqual([`${S}/`]);
  const none = fakeReader({});
  expect(await readSitePages("not a url", none)).toEqual([]);
  expect(none.asked).toEqual([]);
});
