// Task R6a-5 (spec pipeline step 3; feasibility: 4-8% of rows repeat a phone, 8-15% share a domain): one business per registrable website
// domain, then per phone (its last 10 digits). Records that share either key are one business (a chain of keys joins too); every record is
// kept as a source, and the richest one (the most fields filled) leads. A free-mail domain is never a key. Pure.
// Fix round 1 (EN448, review I2): nor is a shared host (a platform, a directory or a site builder's own domain; Overture cuts a website to
// its origin, so facebook.com/joes is facebook.com), and a business's site is its own one among its records (siteOf).
import { isFreeMail } from "./free-mail";
import { registrableDomain } from "./site/confirm";

export type DedupeRecord = {
  id: number;
  domain: string | null;
  phone_e164: string | null;
  website: string | null;
  address: string | null;
  city: string | null;
  postal: string | null;
};

// The registrable domains many businesses share. A builder's own subdomain (joes.wixsite.com, registrableDomain's) stays the business's.
// ponytail: a fixed list of the common ones; add hosts as runs meet them.
const SHARED_HOSTS = new Set(["facebook.com", "fb.com", "fb.me", "instagram.com", "tiktok.com", "youtube.com", "linkedin.com", "twitter.com", "x.com", "google.com",
  "g.page", "goo.gl", "business.site", "linktr.ee", "yelp.com", "yelp.ca", "nextdoor.com", "angi.com", "homeadvisor.com", "thumbtack.com", "bbb.org",
  "yellowpages.com", "houzz.com", "porch.com", "manta.com", "mapquest.com", "wix.com", "wixsite.com", "godaddy.com", "godaddysites.com", "square.site",
  "squareup.com", "squarespace.com", "weebly.com", "wordpress.com", "blogspot.com", "webflow.io", "carrd.co", "myshopify.com", "github.io"]);
const ownDomain = (r: DedupeRecord) => {
  const domain = r.domain?.trim().toLowerCase().replace(/\.+$/, "").replace(/^www\./, "");
  if (!domain || isFreeMail(domain)) return null;
  const registrable = registrableDomain(domain);
  return SHARED_HOSTS.has(registrable) ? null : registrable;
};
const domainKey = (r: DedupeRecord) => {
  const domain = ownDomain(r);
  return domain ? `domain:${domain}` : null;
};
const phoneKey = (r: DedupeRecord) => {
  const digits = r.phone_e164?.replace(/\D/g, "").slice(-10);
  return digits?.length === 10 ? `phone:${digits}` : null;
};

export function dedupeKey(r: DedupeRecord): string {
  return domainKey(r) ?? phoneKey(r) ?? `record:${r.id}`;
}

const richness = (r: DedupeRecord) => [r.domain, r.phone_e164, r.website, r.address, r.city, r.postal].filter((v) => v !== null && v !== "").length;

/** The records as businesses, in the order each first appears, the richest record of each first. */
export function dedupe<R extends DedupeRecord>(records: R[]): R[][] {
  const parent = records.map((_, i) => i);
  const root = (i: number): number => (parent[i] === i ? i : (parent[i] = root(parent[i]!)));
  const owner = new Map<string, number>();
  records.forEach((r, i) => {
    for (const key of [domainKey(r), phoneKey(r)]) {
      if (!key) continue;
      const j = owner.get(key);
      if (j === undefined) owner.set(key, i);
      else parent[Math.max(root(i), root(j))] = Math.min(root(i), root(j));
    }
  });
  const groups = new Map<number, R[]>();
  records.forEach((r, i) => groups.set(root(i), [...(groups.get(root(i)) ?? []), r]));
  return [...groups.entries()].sort(([a], [b]) => a - b).map(([, g]) => g.map((r, i) => ({ r, i })).sort((a, b) => richness(b.r) - richness(a.r) || a.i - b.i).map(({ r }) => r));
}

/** A business's website: the first of its records' on a domain of its own, else the first one given; null with none. */
export const siteOf = (group: DedupeRecord[]): string | null =>
  group.find((r) => r.website && ownDomain(r))?.website ?? group.find((r) => r.website)?.website ?? null;
