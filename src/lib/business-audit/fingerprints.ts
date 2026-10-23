// Tools whose code or links show on a site (spec §5.11). One entry per tool, from the vendor's own install or embed page (source_url,
// read on `checked`): a tool without such a page gets no entry. `tool` is the catalog's tool name (software-prices.json), or null for a
// tool the catalog does not price (a financing provider). A trace proves the tool is installed, not the plan. Pure.
// Read 2026-10-22 and left out, because the vendor's page did not show the code's address: Podium, Birdeye, NiceJob, Jotform, Mailchimp,
// Constant Contact, Keap, Broadly, Signpost, Thryv, Jobber, Clio Grow, Lawmatics, Roofr, Boulevard, Vagaro, Mindbody, Mangomint,
// Fresha, Square Appointments, Zenoti and Wisetack. A med spa's booking platform therefore shows only as a booking link (site-rules.ts).
import type { ParsedPage } from "./parse";

export type Fingerprint = {
  name: string;
  tool: string | null;
  kind: "booking" | "chat" | "form" | "reviews" | "site_builder" | "financing" | "texting" | "other";
  // a script, frame or link host, or a host below it ("cdn.callrail.com" matches itself and its subdomains, never "xcdn.callrail.com");
  // "*.vendor.com" only a business's own subdomain, never the vendor's site itself or its www (review M6)
  hosts: string[];
  // "host/path-prefix" of a link: the host matches as above and the path goes on past the prefix (a business's own page, never the
  // vendor's home or a bare /go/; review M6)
  link_patterns: string[];
  source_url: string;
  checked: string;
};

export const FINGERPRINTS: readonly Fingerprint[] = Object.freeze([
  { name: "HighLevel (GoHighLevel)", tool: "HighLevel (GoHighLevel)", kind: "chat", hosts: ["widgets.leadconnectorhq.com"], link_patterns: [],
    source_url: "https://help.gohighlevel.com/support/solutions/articles/48001191051-web-chat-widget-advanced-configuration-public-api-events", checked: "2026-10-22" },
  { name: "HubSpot", tool: "HubSpot", kind: "other", hosts: ["js.hs-scripts.com"], link_patterns: [],
    source_url: "https://developers.hubspot.com/docs/api-reference/legacy/tracking-code-v1/overview", checked: "2026-10-22" },
  { name: "Calendly", tool: "Calendly", kind: "booking", hosts: ["assets.calendly.com"], link_patterns: ["calendly.com/"],
    source_url: "https://developer.calendly.com/api-docs/overview/embedding/getting-started", checked: "2026-10-22" },
  // the page's scheduling address is <business>.acuityscheduling.com/schedule.php, as a link or an embedded frame
  { name: "Acuity Scheduling", tool: "Acuity Scheduling", kind: "booking", hosts: ["*.acuityscheduling.com"], link_patterns: [],
    source_url: "https://developers.acuityscheduling.com/v1.0/docs/embedding", checked: "2026-10-22" },
  { name: "Tidio", tool: "Tidio", kind: "chat", hosts: ["code.tidio.co"], link_patterns: [],
    source_url: "https://developers.tidio.com/docs/widget-code-snipets", checked: "2026-10-22" },
  { name: "LiveChat (Text by LiveChat)", tool: "LiveChat (Text by LiveChat)", kind: "chat", hosts: ["cdn.livechatinc.com"], link_patterns: [],
    source_url: "https://www.livechat.com/help/livechat-for-multiple-websites/", checked: "2026-10-22" },
  { name: "CallRail", tool: "CallRail", kind: "other", hosts: ["cdn.callrail.com"], link_patterns: [],
    source_url: "https://apidocs.callrail.com/", checked: "2026-10-22" },
  { name: "ServiceTitan", tool: "ServiceTitan", kind: "booking", hosts: ["embed.scheduler.servicetitan.com"], link_patterns: [],
    source_url: "https://help.servicetitan.com/v1/docs/scheduling-pro-scheduler-installation-guide", checked: "2026-10-22" },
  { name: "Squarespace", tool: "Squarespace", kind: "site_builder", hosts: ["static1.squarespace.com", "static.squarespace.com", "images.squarespace-cdn.com"], link_patterns: [],
    source_url: "https://support.squarespace.com/hc/en-us/articles/205812748-Image-and-file-URLs-in-Squarespace", checked: "2026-10-22" },
  { name: "Wix", tool: "Wix", kind: "site_builder", hosts: ["static.parastorage.com"], link_patterns: [],
    source_url: "https://support.wix.com/en/article/single-video-player-adding-a-video-from-vimeo", checked: "2026-10-22" },
  { name: "Housecall Pro", tool: "Housecall Pro", kind: "chat", hosts: ["chat.housecallpro.com"], link_patterns: [],
    source_url: "https://help.housecallpro.com/en/articles/6060766-add-a-chat-widget-to-your-website", checked: "2026-10-22" },
  { name: "CareCredit", tool: null, kind: "financing", hosts: [], link_patterns: ["carecredit.com/go/"],
    source_url: "https://www.carecredit.com/providers/marketing-toolkit/custom-link/", checked: "2026-10-22" },
  { name: "Sunbit", tool: null, kind: "financing", hosts: ["apply.sunbit.com"], link_patterns: [],
    source_url: "https://sunbit.com/marketing-kit-library/auto-website-templates/", checked: "2026-10-22" },
] satisfies Fingerprint[]);

// `from` "requests": the host was in the list Google's speed test saw the home page load (scripts that add scripts).
export type Detection = { index: number; url: string; host_or_link: string; from: "page" | "requests" };

const hostIs = (host: string, wanted: string) =>
  wanted.startsWith("*.") ? host.endsWith(wanted.slice(1)) && !host.startsWith("www.") : host === wanted || host.endsWith(`.${wanted}`);
const linkIs = (href: string, pattern: string) => {
  if (!URL.canParse(href)) return false;
  const url = new URL(href);
  const slash = pattern.indexOf("/");
  const prefix = pattern.slice(slash);
  return hostIs(url.hostname.toLowerCase(), pattern.slice(0, slash)) && url.pathname.startsWith(prefix) && url.pathname.length > prefix.length;
};

// The first place each fingerprint shows: the pages in order (scripts, frames, links), then the speed test's request list (home page).
export function detect(pages: ParsedPage[], requestHosts: string[]): Detection[] {
  const found: Detection[] = [];
  FINGERPRINTS.forEach((f, index) => {
    for (const page of pages) {
      const host = [...page.script_hosts, ...page.iframe_hosts, ...page.links.map((l) => (URL.canParse(l.href) ? new URL(l.href).hostname : ""))].find((h) => f.hosts.some((w) => hostIs(h, w)));
      if (host) return void found.push({ index, url: page.url, host_or_link: host, from: "page" });
      const link = page.links.map((l) => l.href).find((href) => f.link_patterns.some((p) => linkIs(href, p)));
      if (link) return void found.push({ index, url: page.url, host_or_link: link, from: "page" });
    }
    const requested = requestHosts.find((h) => f.hosts.some((w) => hostIs(h.toLowerCase(), w)));
    if (requested && pages[0]) found.push({ index, url: pages[0].url, host_or_link: requested, from: "requests" });
  });
  return found;
}
