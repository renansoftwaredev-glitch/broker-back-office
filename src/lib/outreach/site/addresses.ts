// Task R6a-4 (spec pipeline step 8, feasibility §6 items 3-6): the addresses a site publishes and its "will not share" notice, from pages
// already read (pure; readSitePages reads them). Taken from mailto links, Cloudflare-protected addresses and the visible text (parsePage leaves
// out head, script, style, noscript and template). Free-mail addresses and addresses on a sister or parent company's domain are kept; the
// MX check (mx.ts) comes after. Personal-looking addresses are personal data: the caller stores them only on the lead.
// Fix round 1 (EN441): addresses come only from pages on the home page's domain (a privacy policy hosted elsewhere gives its notice, never
// its host's addresses, review I1); a local part starts and ends with a letter or digit (review m2); a common first name makes an address
// personal-looking, and on a free-mail domain only the site's whole name makes it the business's (review I2).
import type { ParsedPage } from "@/lib/business-audit/parse";
import { isFreeMail } from "@/lib/outreach/free-mail";
import { registrableDomain } from "./confirm";
import { type Notice, noTransferNotice } from "./notice";

export type FoundAddress = { address: string; domain: string; freeMail: boolean; role: boolean; personal: boolean; page: string };

/** private.email_canonical's form (EN428 C9): trimmed as JavaScript trims, lower case, no trailing dot; null when nothing is left. */
export const normaliseAddress = (a: string): string | null => a.trim().toLowerCase().replace(/\.+$/, "") || null;

const LOCAL = "[\\p{L}\\p{N}](?:[\\p{L}\\p{N}._%+'-]*[\\p{L}\\p{N}])?";
const DOMAIN = "[\\p{L}\\p{N}-]+(?:\\.[\\p{L}\\p{N}-]+)+";
const SHAPE = new RegExp(`^${LOCAL}@${DOMAIN}$`, "u");
const IN_TEXT = new RegExp(`${LOCAL}@${DOMAIN}`, "gu");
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
// The 100 most common male and the 100 most common female first names of the 1990 US census (U.S. Census Bureau, "Frequently Occurring First
// Names", https://www2.census.gov/topics/genealogy/1990surnames/dist.male.first and dist.female.first, read 2026-10-26), then common short
// forms (ours). ponytail: a fixed list; a rarer name reads as not a name, and only the role and business tests stand then.
const FIRST_NAMES = new Set([
  "james", "john", "robert", "michael", "william", "david", "richard", "charles", "joseph", "thomas", "christopher", "daniel", "paul", "mark",
  "donald", "george", "kenneth", "steven", "edward", "brian", "ronald", "anthony", "kevin", "jason", "matthew", "gary", "timothy", "jose",
  "larry", "jeffrey", "frank", "scott", "eric", "stephen", "andrew", "raymond", "gregory", "joshua", "jerry", "dennis", "walter", "patrick",
  "peter", "harold", "douglas", "henry", "carl", "arthur", "ryan", "roger", "joe", "juan", "jack", "albert", "jonathan", "justin", "terry",
  "gerald", "keith", "samuel", "willie", "ralph", "lawrence", "nicholas", "roy", "benjamin", "bruce", "brandon", "adam", "harry", "fred",
  "wayne", "billy", "steve", "louis", "jeremy", "aaron", "randy", "howard", "eugene", "carlos", "russell", "bobby", "victor", "martin",
  "ernest", "phillip", "todd", "jesse", "craig", "alan", "shawn", "clarence", "sean", "philip", "chris", "johnny", "earl", "jimmy", "antonio",
  "mary", "patricia", "linda", "barbara", "elizabeth", "jennifer", "maria", "susan", "margaret", "dorothy", "lisa", "nancy", "karen", "betty",
  "helen", "sandra", "donna", "carol", "ruth", "sharon", "michelle", "laura", "sarah", "kimberly", "deborah", "jessica", "shirley", "cynthia",
  "angela", "melissa", "brenda", "amy", "anna", "rebecca", "virginia", "kathleen", "pamela", "martha", "debra", "amanda", "stephanie",
  "carolyn", "christine", "marie", "janet", "catherine", "frances", "ann", "joyce", "diane", "alice", "julie", "heather", "teresa", "doris",
  "gloria", "evelyn", "jean", "cheryl", "mildred", "katherine", "joan", "ashley", "judith", "rose", "janice", "kelly", "nicole", "judy",
  "christina", "kathy", "theresa", "beverly", "denise", "tammy", "irene", "jane", "lori", "rachel", "marilyn", "andrea", "kathryn", "louise",
  "sara", "anne", "jacqueline", "wanda", "bonnie", "julia", "ruby", "lois", "tina", "phyllis", "norma", "paula", "diana", "annie", "lillian",
  "emily", "robin",
  "mike", "dave", "jim", "bob", "rob", "tom", "tony", "bill", "dan", "danny", "matt", "jeff", "greg", "ken", "ron", "don", "rick", "ray", "sam",
  "ben", "nick", "pat", "andy", "alex", "josh", "jake", "jon", "nate", "zach", "luis", "charlie", "chuck", "hank", "kate", "katie", "liz",
  "beth", "sue", "jen", "jenny", "kim", "deb", "cathy",
]);
// a word of the local part that is a first name or begins with one ("mike", "mikehvac")
const nameIn = (word: string) => {
  for (let n = 3; n <= word.length; n++) if (FIRST_NAMES.has(word.slice(0, n))) return true;
  return false;
};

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

// The words of the local part before any "+": a role word makes it a role address; a first name in a word that is not a role word makes it
// personal-looking; otherwise holding the site's whole name (or, off free-mail, a trade word) makes it the business's, and anything else
// looks like a person's (the safe side: "joe@joesplumbing.example" and "mike.hvac@gmail.com" are personal).
function kind(address: string, siteLabel: string, freeMail: boolean): { role: boolean; personal: boolean } {
  const local = address.slice(0, address.lastIndexOf("@")).split("+")[0]!;
  const words = local.split(/[^\p{L}]+/u).filter(Boolean);
  const role = ROLE.has(local) || words.some((w) => ROLE.has(w));
  if (words.some((w) => !ROLE.has(w) && nameIn(w))) return { role, personal: true };
  if (role) return { role, personal: false };
  const joined = local.replace(/[^\p{L}\p{N}]/gu, "");
  const business = (siteLabel.length >= 4 && joined.includes(siteLabel)) || (!freeMail && TRADE.test(joined));
  return { role: false, personal: !business };
}

export function findAddresses(pages: ParsedPage[]): { addresses: FoundAddress[]; notice: Notice } {
  const found = new Map<string, FoundAddress>();
  let notice: Notice = null;
  const site = pages[0] ? registrableDomain(new URL(pages[0].url).hostname) : "";
  const siteLabel = site.split(".")[0]!.replace(/[^\p{L}\p{N}]/gu, "");
  for (const page of pages) {
    const own = registrableDomain(new URL(page.url).hostname) === site;
    const raw = own ? [...page.mailto.flatMap((m) => m.split(",")), ...page.cf_emails.map(decodeCloudflare), ...(page.text.match(IN_TEXT) ?? [])] : [];
    for (const candidate of raw) {
      const address = candidate === null ? null : normaliseAddress(candidate);
      if (!address || found.has(address) || !usable(address)) continue;
      const domain = address.slice(address.lastIndexOf("@") + 1);
      const freeMail = isFreeMail(domain);
      found.set(address, { address, domain, freeMail, ...kind(address, siteLabel, freeMail), page: page.url });
    }
    const said = noTransferNotice(page.text);
    if (said === "email" || (said === "sms_only" && notice === null)) notice = said;
  }
  return { addresses: [...found.values()], notice };
}
