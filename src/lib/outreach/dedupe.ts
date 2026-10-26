// Task R6a-5 (spec pipeline step 3; feasibility: 4-8% of rows repeat a phone, 8-15% share a domain): one business per registrable website
// domain, then per phone (its last 10 digits). Records that share either key are one business (a chain of keys joins too); every record is
// kept as a source, and the richest one (the most fields filled) leads. A free-mail domain is never a key. Pure.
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

const domainKey = (r: DedupeRecord) => {
  const domain = r.domain?.trim().toLowerCase().replace(/\.+$/, "").replace(/^www\./, "");
  return domain && !isFreeMail(domain) ? `domain:${registrableDomain(domain)}` : null;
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
