// A count of tries a minute per key (Task 36's estimate answer limit, lifted in Task 92-2 for the /pay/ page, C04). Callers key it by a
// link token's hash, never the token, so only a holder of that link is slowed, and count a try only once the token is accepted (fix round
// 1, m1): made-up tokens never enter the map, so they can neither fill it nor flush a real link's count. A per-address limit (the /pay
// page's, C597) counts every request before any check, so its map is bounded by the 10,000 below, not by accepted tokens.
// ponytail: in memory, per server instance; Vercel Firewall rate limits on the public links at go-live (spec "Abuse") are the shared guard.
// `windowMs`: a window other than the minute (Task R6a-7 fix round 1: one New run preview per account every 30 seconds).
export function perMinute(max: number, windowMs = 60_000) {
  const hits = new Map<string, { start: number; count: number }>();
  const live = (key: string, now: number) => {
    const hit = hits.get(key);
    return hit && now - hit.start < windowMs ? hit : null;
  };
  return {
    /** True when this key has had `max` tries in the window. Counts nothing. */
    full: (key: string, now = Date.now()): boolean => (live(key, now)?.count ?? 0) >= max,
    /** Counts one try for this key. */
    add: (key: string, now = Date.now()): void => {
      const hit = live(key, now);
      if (hit) {
        hit.count += 1;
        return;
      }
      if (hits.size >= 10_000) for (const [k, v] of hits) if (now - v.start >= windowMs) hits.delete(k); // expired ones go first
      if (hits.size >= 10_000) hits.clear(); // bounded: a token-keyed limit fills only with accepted tokens; an address-keyed one can be cleared
      hits.set(key, { start: now, count: 1 });
    },
  };
}

/**
 * The key a per-address limit counts a caller by (C597 fix round 1, security L3): an IPv4 address whole, an IPv6 address by its /64 (the
 * network one customer or one host is given, so a sweep across its addresses is one caller), an IPv4-mapped one as its IPv4.
 */
export function addressKey(address: string): string {
  const raw = address.trim().replace(/^\[|\]$/g, "").replace(/%.*$/, "").toLowerCase(); // brackets and a zone index are not the address
  if (!raw.includes(":")) return raw;
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(raw);
  if (mapped) return mapped[1]!;
  const [head = "", tail] = raw.split("::");
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const groups = tail === undefined ? left : [...left, ...Array<string>(Math.max(0, 8 - left.length - right.length)).fill("0"), ...right];
  return `${groups.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, "")).join(":")}::/64`;
}
