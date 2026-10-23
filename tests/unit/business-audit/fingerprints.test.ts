import { expect, test } from "vitest";
import { detect, FINGERPRINTS } from "@/lib/business-audit/fingerprints";
import { parsePage } from "@/lib/business-audit/parse";
import { findWords } from "@/lib/business-audit/signals";
import { CATALOG } from "@/lib/proposals/catalog";

// Each fingerprint's trace as its vendor's own page shows it (the page in its source_url).
const SAMPLES: Record<string, string> = {
  "HighLevel (GoHighLevel)": `<script src="https://widgets.leadconnectorhq.com/loader.js" data-resources-url="https://widgets.leadconnectorhq.com/chat-widget/loader.js"></script>`,
  HubSpot: `<script type="text/javascript" id="hs-script-loader" async defer src="//js.hs-scripts.com/1234567.js"></script>`,
  Calendly: `<a href="https://calendly.com/lumen-aesthetics/consult">Book a consult</a>`,
  "Acuity Scheduling": `<iframe src="https://lumen.acuityscheduling.com/schedule.php?owner=123" title="Schedule Appointment"></iframe>`,
  Tidio: `<script src="//code.tidio.co/abcdefghijklmnop.js" async></script>`,
  // its snippet builds the address in a script, so only the page's request list (Google's speed test) shows it
  "LiveChat (Text by LiveChat)": `<script>var lc = document.createElement("script"); lc.src = "https://" + "cdn.livechatinc.com/tracking.js";</script>`,
  CallRail: `<script src="//cdn.callrail.com/companies/183570817/5706dbe6dc972c634a65/12/swap.js"></script>`,
  ServiceTitan: `<script src="https://embed.scheduler.servicetitan.com/scheduler-v1.js" data-api-key="x" defer></script>`,
  Squarespace: `<link rel="stylesheet" href="x.css"><script src="https://static1.squarespace.com/static/vta/5c5a519771c10ba3470d8101/scripts/site-bundle.js"></script>`,
  Wix: `<script src="https://static.parastorage.com/unpkg/react@18.3.1/umd/react.production.min.js"></script>`,
  "Housecall Pro": `<script src="https://chat.housecallpro.com/proChat.js" data-token="x"></script>`,
  CareCredit: `<a href="https://www.carecredit.com/go/589BKH/">Apply with CareCredit</a>`,
  Sunbit: `<iframe src="https://apply.sunbit.com/lumen-aesthetics" title="Financing"></iframe>`,
};
const named = (f: (typeof FINGERPRINTS)[number]) => f.name;

test("every fingerprint has a vendor source URL and a checked date, and every tool name is a catalog tool", () => {
  const tools = new Set(CATALOG.map((r) => r.tool));
  expect(FINGERPRINTS.length).toBeGreaterThanOrEqual(13);
  for (const f of FINGERPRINTS) {
    expect(f.source_url, f.name).toMatch(/^https:\/\//);
    expect(f.checked, f.name).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(f.hosts.length + f.link_patterns.length, f.name).toBeGreaterThan(0);
    if (f.tool !== null) {
      expect(tools.has(f.tool), f.tool).toBe(true);
      expect(f.name).toBe(f.tool);
    }
  }
  expect(new Set(FINGERPRINTS.map(named)).size).toBe(FINGERPRINTS.length);
  expect(Object.keys(SAMPLES).sort()).toEqual(FINGERPRINTS.map(named).sort()); // a new fingerprint needs its sample
});

const REQUESTS: Record<string, string[]> = { "LiveChat (Text by LiveChat)": ["lumen.example", "cdn.livechatinc.com"] };
test.each(FINGERPRINTS.map((f, i) => [f.name, i] as const))("%s is detected on its sample page, and only it", (name, index) => {
  const page = parsePage("https://lumen.example/", `<html><body>${SAMPLES[name]}</body></html>`);
  const found = detect([page], REQUESTS[name] ?? []);
  expect(found).toEqual([{ index, url: "https://lumen.example/", host_or_link: expect.any(String), from: REQUESTS[name] ? "requests" : "page" }]);
});

test("a host loaded only by a script (request list) is detected, on the home page", () => {
  const home = parsePage("https://lumen.example/", "<p>Welcome</p>");
  const about = parsePage("https://lumen.example/about", "<p>About</p>");
  expect(detect([home, about], ["lumen.example", "widgets.leadconnectorhq.com"])).toEqual([
    { index: FINGERPRINTS.findIndex((f) => f.name === "HighLevel (GoHighLevel)"), url: "https://lumen.example/", host_or_link: "widgets.leadconnectorhq.com", from: "requests" },
  ]);
});

test("a host must match whole labels: a look-alike domain is not the vendor", () => {
  const page = parsePage("https://lumen.example/", `<script src="https://notcode.tidio.co.evil.example/x.js"></script><a href="https://mycalendly.com/x">x</a>`);
  expect(detect([page], [])).toEqual([]);
});

test("findWords matches whole words in any case and quotes at most 200 characters around the first one", () => {
  const long = `${"Intro words. ".repeat(30)}Meet our Nurse Practitioner, Jane Doe. ${"More words. ".repeat(30)}`;
  const pages = [parsePage("https://lumen.example/", "<p>Nothing here about a practitioner's nursery.</p>"), parsePage("https://lumen.example/team", `<p>${long}</p>`)];
  const hit = findWords(pages, ["nurse practitioner", "rn"]);
  expect(hit!.url).toBe("https://lumen.example/team");
  expect(hit!.quote).toContain("Nurse Practitioner");
  expect(hit!.quote.length).toBeLessThanOrEqual(200);
  expect(findWords(pages, ["nurse"])!.url).toBe("https://lumen.example/team"); // "nursery" is not "nurse"
  expect(findWords(pages, ["botox"])).toBeNull();
  expect(findWords([parsePage("https://x.example/", "<p>Open 24/7 for emergencies</p>")], ["24/7"])).toMatchObject({ quote: "Open 24/7 for emergencies" });
});

// Review M6: a link to the vendor's own site (a blog post about it) is not the tool installed.
test("a link to the vendor's own home or pages is not the tool installed", () => {
  const blog = parsePage("https://lumen.example/blog", ["https://acuityscheduling.com/", "https://www.acuityscheduling.com/pricing", "https://calendly.com/",
    "https://calendly.com", "https://www.carecredit.com/go/"].map((href) => `<a href="${href}">x</a>`).join(""));
  expect(detect([blog], [])).toEqual([]);
  const booked = parsePage("https://lumen.example/", `<a href="https://lumen.acuityscheduling.com/schedule.php">Book</a><a href="https://calendly.com/lumen">Talk</a>`);
  expect(detect([booked], []).map((d) => FINGERPRINTS[d.index]!.name)).toEqual(["Calendly", "Acuity Scheduling"]);
});
