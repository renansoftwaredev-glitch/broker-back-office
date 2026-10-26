// Task R6a-4 (spec pipeline step 8, feasibility §6 items 3-6): the addresses a site publishes and its "will not share" notice, from pages
// already read (pure; readSitePages reads them). Taken from mailto links, Cloudflare-protected addresses and the visible text (parsePage leaves
// out head, script, style, noscript and template). Free-mail addresses and addresses on a sister or parent company's domain are kept; the
// MX check (mx.ts) comes after. Personal-looking addresses are personal data: the caller stores them only on the lead.
import type { ParsedPage } from "@/lib/business-audit/parse";
import { isFreeMail } from "@/lib/outreach/free-mail";
import { registrableDomain } from "./confirm";
import { type Notice, noTransferNotice } from "./notice";

export type FoundAddress = { address: string; domain: string; freeMail: boolean; role: boolean; personal: boolean; page: string };

/** private.email_canonical's form (EN428 C9): trimmed as JavaScript trims, lower case, no trailing dot; null when nothing is left. */
export const normaliseAddress = (a: string): string | null => a.trim().toLowerCase().replace(/\.+$/, "") || null;

const SHAPE = /^[\p{L}\p{N}._%+'-]+@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+$/u;
const IN_TEXT = /[\p{L}\p{N}._%+'-]+@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+/gu;
const REFUSED_PREFIXES = ["noreply", "no-reply", "donotreply", "postmaster", "abuse", "mailer-daemon"];
// ponytail: the common throwaway services and the usual placeholders, not a full list; add domains as they are met.
const DISPOSABLE = new Set(["mailinator.com", "guerrillamail.com", "10minutemail.com", "temp-mail.org", "yopmail.com", "trashmail.com", "sharklasers.com",
  "getnada.com", "dispostable.com", "maildrop.cc", "throwawaymail.com"]);
const PLACEHOLDER = new Set(["example.com", "example.net", "example.org", "domain.com", "yourdomain.com", "yoursite.com", "website.com"]);
const FILE = /\.(?:png|jpe?g|gif|webp|svg|css|js)$/;
const ROLE = new Set(["info", "office", "service", "services", "contact", "contactus", "sales", "support", "admin", "hello", "team", "help", "billing",
  "accounts", "accounting", "dispatch", "schedule", "scheduling", "booking", "bookings", "appointments", "estimates", "quotes", "customerservice",
  "customer", "careers", "jobs", "hr", "marketing", "mail", "inquiries", "inquiry", "enquiries", "frontdesk", "reception", "orders", "parts",
  "warranty", "service-department"]);
const TRADE = /plumb|hvac|aircondition|heating|cooling|furnace|drain|sewer|roof|electric|mechanical/;

// Cloudflare's email protection: the first byte is the key, each next byte XOR the key is the address's UTF-8.
function decodeCloudflare(hex: string): string | null {
  if (!/^(?:[0-9a-f]{2}){2,}$/i.test(hex)) return null;
  const bytes = hex.match(/../g)!.map((b) => parseInt(b, 16));
  return Buffer.from(bytes.slice(1).map((b) => b ^ bytes[0]!)).toString("utf8");
}

function usable(address: string): boolean {
  if (!SHAPE.test(address)) return false;
  const at = address.lastIndexOf("@");
  const local = address.slice(0, at);
  const domain = address.slice(at + 1);
  return !REFUSED_PREFIXES.some((p) => local.startsWith(p)) && !DISPOSABLE.has(domain) && !PLACEHOLDER.has(domain) && !FILE.test(domain);
}

// The words of the local part before any "+": a role word makes it a role address; holding the site's whole name or a trade word, it is
// the business's; otherwise it looks like a person's (the safe side: "joe@joesplumbing.example" is personal).
function kind(address: string, siteLabel: string): { role: boolean; personal: boolean } {
  const local = address.slice(0, address.lastIndexOf("@")).split("+")[0]!;
  const words = local.split(/[._-]+/);
  if (ROLE.has(local) || words.some((w) => ROLE.has(w))) return { role: true, personal: false };
  const joined = local.replace(/[^\p{L}\p{N}]/gu, "");
  const business = (siteLabel.length >= 4 && joined.includes(siteLabel)) || TRADE.test(joined);
  return { role: false, personal: !business };
}

export function findAddresses(pages: ParsedPage[]): { addresses: FoundAddress[]; notice: Notice } {
  const found = new Map<string, FoundAddress>();
  let notice: Notice = null;
  for (const page of pages) {
    const host = new URL(page.url).hostname;
    const siteLabel = registrableDomain(host).split(".")[0]!.replace(/[^\p{L}\p{N}]/gu, "");
    const raw = [...page.mailto.flatMap((m) => m.split(",")), ...page.cf_emails.map(decodeCloudflare), ...(page.text.match(IN_TEXT) ?? [])];
    for (const candidate of raw) {
      const address = candidate === null ? null : normaliseAddress(candidate);
      if (!address || found.has(address) || !usable(address)) continue;
      const domain = address.slice(address.lastIndexOf("@") + 1);
      found.set(address, { address, domain, freeMail: isFreeMail(domain), ...kind(address, siteLabel), page: page.url });
    }
    const said = noTransferNotice(page.text);
    if (said === "email" || (said === "sms_only" && notice === null)) notice = said;
  }
  return { addresses: [...found.values()], notice };
}
