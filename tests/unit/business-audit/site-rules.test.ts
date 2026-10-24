import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { FINDINGS } from "@/lib/business-audit/checks";
import { detect, FINGERPRINTS } from "@/lib/business-audit/fingerprints";
import { INDUSTRY_AUDITS } from "@/lib/business-audit/industries";
import { parsePage } from "@/lib/business-audit/parse";
import { type SiteInput, siteFindings } from "@/lib/business-audit/site-rules";
import { claimProblems } from "@/lib/funding/claims";

const AT = "2026-10-22T15:00:00.000Z";
const HTTPS = { used: true, certificate_ok: true, redirects_to_https: true, hsts: true };
// Every test page carries some plain text (no check's words), so it reads as a page a person can read (review M5).
const FILLER = "<p>We care for every client with skill and attention. Our team is glad to help you, and we look forward to seeing you soon.</p>";
const page = (path: string, body: string, head = "") => parsePage(`https://lumen.example${path}`, `<html><head>${head}</head><body>${body}${FILLER}</body></html>`);

// A bare site: one page, nothing on it.
const bare = [page("/", "<h1>Lumen</h1><p>Welcome.</p>"), page("/about", "<p>About us.</p>")];
const input = (over: Partial<SiteInput> = {}): SiteInput => ({
  pages: bare, partial: [], capturedAt: AT, detections: [], pack: null, https: HTTPS, googlebotBlocked: false, ...over,
});
const keys = (findings: ReturnType<typeof siteFindings>) => findings.map((f) => f.key).sort();
const find = (findings: ReturnType<typeof siteFindings>, key: string) => findings.find((f) => f.key === key);

test("an absence finding names the pages read", () => {
  const findings = siteFindings(input());
  const booking = find(findings, "no_online_booking")!;
  expect(booking).toMatchObject({ check_key: "booking", kind: "lack", severity: 3, sentence: "We did not find a way to book online on the 2 pages we read on Oct 22, 2026." });
  expect(booking.evidence).toEqual([{ kind: "pages_read", pages: ["https://lumen.example/", "https://lumen.example/about"], captured_at: AT }]);
  for (const f of findings.filter((x) => x.sentence.startsWith("We did not find"))) expect(f.evidence[0]!.kind, f.key).toBe("pages_read");
  // a bare site lacks every generic thing the site rules look for
  expect(keys(findings)).toEqual(["no_chat_or_text", "no_description", "no_local_data", "no_online_booking", "no_privacy_policy", "no_social_links", "no_title", "no_web_form", "phone_not_on_site"].sort());
});

test("a booking widget seen means no no_online_booking finding; so does a booking link", () => {
  const acuity = FINGERPRINTS.findIndex((f) => f.name === "Acuity Scheduling");
  expect(find(siteFindings(input({ detections: [{ index: acuity, url: "https://lumen.example/", host_or_link: "lumen.acuityscheduling.com", from: "page" }] })), "no_online_booking")).toBeUndefined();
  const linked = [page("/", `<a href="https://lumen.example/appointments">Book now</a>`)];
  expect(find(siteFindings(input({ pages: linked })), "no_online_booking")).toBeUndefined();
  const facebook = [page("/", `<a href="https://www.facebook.com/lumen">Facebook</a>`)];
  expect(find(siteFindings(input({ pages: facebook })), "no_online_booking")).toBeDefined(); // "book" inside a host is no booking
});

test("search basics: a title, a description, local data and a phone seen on the site are not lacks; noindex or a robots.txt closed to Google is", () => {
  const home = parsePage("https://lumen.example/", readFileSync("tests/fixtures/business-audit/pages/lumen-home.html", "utf8"));
  const findings = siteFindings(input({ pages: [home] }));
  for (const key of ["no_title", "no_description", "phone_not_on_site", "no_web_form", "no_chat_or_text", "no_online_booking", "no_social_links"]) expect(find(findings, key), key).toBeUndefined();
  expect(find(findings, "no_local_data")).toBeDefined(); // name and address, but no telephone in its local data
  const noindex = page("/", "<p>x</p>", `<meta name="robots" content="noindex, nofollow">`);
  expect(find(siteFindings(input({ pages: [noindex] })), "not_indexable")).toMatchObject({
    sentence: "Your home page asks search engines not to list it (read Oct 22, 2026).",
    evidence: [{ kind: "page", url: "https://lumen.example/", quote: "noindex, nofollow", captured_at: AT }],
  });
  expect(find(siteFindings(input({ googlebotBlocked: true })), "not_indexable")!.sentence).toBe("Your robots.txt file closes your home page to Google's search crawler (read Oct 22, 2026).");
});

test("an offer the pack does not list is never a lack", () => {
  const law = siteFindings(input({ pack: INDUSTRY_AUDITS["law-firm"]! }));
  for (const key of ["no_prices_shown", "no_financing_shown", "no_membership_shown"]) expect(find(law, key), key).toBeUndefined();
  const spa = siteFindings(input({ pack: INDUSTRY_AUDITS["med-spa"]! }));
  expect(keys(spa).filter((k) => k.startsWith("no_") && k.endsWith("_shown"))).toEqual(["no_financing_shown", "no_membership_shown"]);
  expect(find(spa, "no_financing_shown")!.sentence).toBe("We did not find a financing option on the 2 pages we read on Oct 22, 2026.");
  // financing shown in words, or a financing provider seen, is no lack
  const words = [page("/", "<p>Ask about our monthly payment plans and financing.</p>")];
  expect(find(siteFindings(input({ pages: words, pack: INDUSTRY_AUDITS["med-spa"]! })), "no_financing_shown")).toBeUndefined();
  const sunbit = FINGERPRINTS.findIndex((f) => f.name === "Sunbit");
  expect(find(siteFindings(input({ pack: INDUSTRY_AUDITS["med-spa"]!, detections: [{ index: sunbit, url: "https://lumen.example/", host_or_link: "apply.sunbit.com", from: "page" }] })), "no_financing_shown")).toBeUndefined();
});

test("med spa: no gallery, no credentials and no consult booking are lacks with the pack's sentences", () => {
  const spa = siteFindings(input({ pack: INDUSTRY_AUDITS["med-spa"]! }));
  const industry = spa.filter((f) => f.check_key === "industry");
  expect(industry.map((f) => [f.key, f.kind, f.severity, f.sentence])).toEqual([
    ["no_before_after_gallery", "lack", 2, "We did not find a before-and-after gallery on the 2 pages we read on Oct 22, 2026."],
    ["no_provider_credentials", "lack", 2, "We did not find the providers' names and credentials on the 2 pages we read on Oct 22, 2026."],
    ["no_consult_booking", "lack", 3, "We did not find a way to book a consultation online on the 2 pages we read on Oct 22, 2026."],
  ]);
  const full = [page("/", "<p>See our before and after gallery.</p><p>Jane Doe, RN, our nurse injector.</p><a href='/c'>Book a consultation</a>")];
  expect(siteFindings(input({ pages: full, pack: INDUSTRY_AUDITS["med-spa"]! })).filter((f) => f.check_key === "industry")).toEqual([]);
});

test("no HTTPS, a bad certificate and no privacy page are lacks; HSTS missing alone is information", () => {
  const plain = siteFindings(input({ https: { used: false, certificate_ok: true, redirects_to_https: false, hsts: false } }));
  expect(find(plain, "no_https")).toMatchObject({ kind: "lack", sentence: "Your site did not open over a secure (https) connection when we read it on Oct 22, 2026." });
  expect(find(plain, "no_hsts")).toBeUndefined(); // not sent over http, so not asked of it
  const cert = siteFindings(input({ https: { used: true, certificate_ok: false, redirects_to_https: true, hsts: false } }));
  expect(find(cert, "certificate_problem")).toMatchObject({ kind: "lack", sentence: "Your site's security certificate was not valid when we read it on Oct 22, 2026." });
  expect(find(cert, "no_https")).toBeUndefined();
  const loose = siteFindings(input({ https: { used: true, certificate_ok: true, redirects_to_https: false, hsts: false } }));
  expect([find(loose, "no_hsts")?.kind, find(loose, "no_https_redirect")?.kind]).toEqual(["info", "info"]);
  // Fix round 1, I1: a plain address that never answered (deferred, timed out, failed) is unknown, so nothing is said about it
  const unknown = siteFindings(input({ https: { used: true, certificate_ok: true, redirects_to_https: null, hsts: true } }));
  expect(find(unknown, "no_https_redirect")).toBeUndefined();
  expect(find(siteFindings(input()), "no_privacy_policy")).toMatchObject({ kind: "lack" });
  const privacy = [page("/", `<a href="/legal">Privacy Policy</a>`)];
  expect(find(siteFindings(input({ pages: privacy })), "no_privacy_policy")).toBeUndefined();
});

test("a tool_seen finding carries the tool, the host and the page; its sentence names no tool", () => {
  const highLevel = FINGERPRINTS.findIndex((f) => f.name === "HighLevel (GoHighLevel)");
  const careCredit = FINGERPRINTS.findIndex((f) => f.name === "CareCredit");
  const findings = siteFindings(input({ detections: [
    { index: highLevel, url: "https://lumen.example/about", host_or_link: "widgets.leadconnectorhq.com", from: "page" },
    { index: careCredit, url: "https://lumen.example/", host_or_link: "https://www.carecredit.com/go/589BKH/", from: "requests" },
  ] }));
  const seen = findings.filter((f) => f.key === "tool_seen");
  expect(seen).toEqual([
    {
      check_key: "tools", key: "tool_seen", kind: "info", severity: 1, values: [],
      sentence: "We saw a chat tool on your page /about on Oct 22, 2026.",
      tool: { name: "HighLevel (GoHighLevel)", catalog: "HighLevel (GoHighLevel)", kind: "chat", host_or_link: "widgets.leadconnectorhq.com" },
      evidence: [{ kind: "page", url: "https://lumen.example/about", captured_at: AT }],
    },
    {
      check_key: "tools", key: "tool_seen", kind: "info", severity: 1, values: [],
      sentence: "We saw a financing option on your home page on Oct 22, 2026.",
      tool: { name: "CareCredit", catalog: null, kind: "financing", host_or_link: "https://www.carecredit.com/go/589BKH/" },
      evidence: [{ kind: "api", service: "Google's mobile speed test", url: "https://lumen.example/", fields: ["lighthouseResult.audits.network-requests"], captured_at: AT }],
    },
  ]);
  expect(find(findings, "no_chat_or_text")).toBeUndefined(); // the chat tool counts
});

test("every finding sentence passes the claims check, fits 300 characters and uses a registry key or the pack's signal", () => {
  const everything = detect([page("/", Object.values({
    a: `<script src="https://widgets.leadconnectorhq.com/loader.js"></script>`, b: `<script src="//js.hs-scripts.com/1.js"></script>`,
  }).join(""))], ["cdn.callrail.com", "static.parastorage.com"]);
  for (const pack of [null, ...Object.values(INDUSTRY_AUDITS)]) {
    for (const https of [HTTPS, { used: false, certificate_ok: true, redirects_to_https: false, hsts: false }, { used: true, certificate_ok: false, redirects_to_https: false, hsts: false }]) {
      for (const f of siteFindings(input({ pack, https, detections: everything, googlebotBlocked: true }))) {
        expect(claimProblems(f.sentence), f.sentence).toEqual([]);
        expect(f.sentence.length, f.key).toBeLessThanOrEqual(300);
        const known = Object.hasOwn(FINDINGS, f.key) || (pack?.signals.some((s) => s.key === f.key) ?? false);
        expect(known, f.key).toBe(true);
        if (f.kind === "lack") expect(f.evidence.length, f.key).toBeGreaterThan(0);
      }
    }
  }
});

// Review I1: a page read only in part (cut, or cut short by the timer or a dropped connection) shows what it shows, and proves no absence.
test("no absence is drawn from a page read only in part", () => {
  const cutHome = page("/", "<h1>Lumen</h1>");
  const about = page("/about", "<p>About us.</p><a href='/privacy'>Privacy</a>");
  const findings = siteFindings(input({ pages: [cutHome, about], partial: [cutHome.url] }));
  expect(find(findings, "no_online_booking")).toMatchObject({
    sentence: "We did not find a way to book online on the 1 page we read on Oct 22, 2026.",
    evidence: [{ kind: "pages_read", pages: ["https://lumen.example/about"], captured_at: AT }],
  });
  expect(find(findings, "no_title")).toBeUndefined(); // the home page's head may not have arrived
  expect(find(findings, "no_privacy_policy")).toBeUndefined(); // seen on a full page
  // a partial page still shows what it shows: its booking link counts
  const booked = page("/", `<a href="/book">Book now</a>`);
  expect(find(siteFindings(input({ pages: [booked, about], partial: [booked.url] })), "no_online_booking")).toBeUndefined();
  // nothing read in full: no absence at all
  const allCut = siteFindings(input({ pages: [cutHome], partial: [cutHome.url], pack: INDUSTRY_AUDITS["med-spa"]! }));
  expect(allCut.filter((f) => f.sentence.startsWith("We did not find") || f.key === "no_title" || f.key === "no_description")).toEqual([]);
});

// Review I3: a consult signal never contradicts booking the site shows (a booking tool or a booking link).
test("no_consult_booking does not fire on a med spa that books online, whatever link or tool shows it", () => {
  const acuity = FINGERPRINTS.findIndex((f) => f.name === "Acuity Scheduling");
  const spa = INDUSTRY_AUDITS["med-spa"]!;
  const treat = [page("/", "<p>Book your treatment online any time.</p>")];
  const withTool = siteFindings(input({ pages: treat, pack: spa, detections: [{ index: acuity, url: "https://lumen.example/", host_or_link: "lumen.acuityscheduling.com", from: "page" }] }));
  expect([find(withTool, "no_online_booking"), find(withTool, "no_consult_booking")]).toEqual([undefined, undefined]);
  const withLink = siteFindings(input({ pages: [page("/", `<a href="https://lumen.example/appointments">Reserve</a>`)], pack: spa }));
  expect(find(withLink, "no_consult_booking")).toBeUndefined();
  // a law firm's consultation path is met the same way
  const law = siteFindings(input({ pages: [page("/", `<a href="https://calendly.com/lumen-law/intro">Schedule time with us</a>`)], pack: INDUSTRY_AUDITS["law-firm"]! }));
  expect(find(law, "no_free_consultation_path")).toBeUndefined();
  // with no booking anywhere it is still a lack
  expect(find(siteFindings(input({ pack: spa })), "no_consult_booking")).toBeDefined();
});

// Review M5: a page built by scripts shows almost no text to a reader that runs none; its absences would all be false.
test("pages with almost no text are not judged for what is missing, and say why", () => {
  const shell = parsePage("https://lumen.example/", `<html><head><title>Lumen</title><meta name="description" content="Med spa"></head>
    <body><div id="root"></div><noscript>You need to enable JavaScript to run this app.</noscript></body></html>`);
  const findings = siteFindings(input({ pages: [shell], pack: INDUSTRY_AUDITS["med-spa"]! }));
  expect(findings.filter((f) => f.sentence.startsWith("We did not find"))).toEqual([]);
  expect(find(findings, "site_not_readable")).toMatchObject({
    check_key: "basics", kind: "info",
    sentence: "Your pages show almost no text until a browser runs their scripts, so we did not judge what is missing from them (read Oct 22, 2026).",
    evidence: [{ kind: "pages_read", pages: ["https://lumen.example/"], captured_at: AT }],
  });
  const cut = page("/", "<h1>Lumen</h1>");
  expect(find(siteFindings(input({ pages: [cut], partial: [cut.url] })), "site_not_readable")!.sentence).toBe(
    "We could not read your pages in full on Oct 22, 2026, so we did not judge what is missing from them.",
  );
  expect(find(siteFindings(input()), "site_not_readable")).toBeUndefined();
});

// Batch A re-review Minor B: each page is judged on its own. A home page built by scripts beside one plain page (here a privacy page) is a
// site built by scripts: the reviewer's probe drew 11 med-spa lacks from it, every one about the empty shell.
test("a script-built home page beside one plain page is not judged for what is missing", () => {
  const shell = parsePage("https://lumen.example/", `<html><head><title>Lumen</title><meta name="description" content="Med spa"></head>
    <body><div id="root"></div><noscript>You need to enable JavaScript to run this app.</noscript></body></html>`);
  const privacy = parsePage("https://lumen.example/privacy", `<html><body><h1>Privacy</h1><p>${"We keep the details you share with us private and use them only to answer you. ".repeat(3)}</p></body></html>`);
  expect(privacy.text.length).toBeGreaterThan(200);
  const findings = siteFindings(input({ pages: [shell, privacy], pack: INDUSTRY_AUDITS["med-spa"]! }));
  expect(findings.filter((f) => f.kind === "lack")).toEqual([]);
  expect(find(findings, "site_not_readable")!.sentence).toBe(
    "Your pages show almost no text until a browser runs their scripts, so we did not judge what is missing from them (read Oct 22, 2026).",
  );
  // a readable home page beside a script-built inner page: the inner page is left out of the pages judged
  const inner = parsePage("https://lumen.example/book", `<html><body><div id="app"></div></body></html>`);
  const judged = find(siteFindings(input({ pages: [bare[0]!, inner] })), "no_online_booking")!;
  expect(judged.sentence).toBe("We did not find a way to book online on the 1 page we read on Oct 22, 2026.");
  expect(judged.evidence).toEqual([{ kind: "pages_read", pages: ["https://lumen.example/"], captured_at: AT }]);
});
