// A count of posts a minute per key (Task 36's estimate answer limit, lifted in Task 92-2 for the /pay/ page, C04). Callers key it by a
// link token's hash, never the token, so only a holder of that link is slowed.
// ponytail: in memory, per server instance; Vercel Firewall rate limits on the public links at go-live (spec "Abuse") are the shared guard.
export function perMinute(max: number): (key: string, now?: number) => boolean {
  const hits = new Map<string, { start: number; count: number }>();
  /** Counts one post for this key; true when it is over `max` this minute. */
  return (key, now = Date.now()) => {
    const hit = hits.get(key);
    if (!hit || now - hit.start >= 60_000) {
      if (hits.size > 10_000) hits.clear(); // bounded: a flood of keys cannot grow it without end
      hits.set(key, { start: now, count: 1 });
      return false;
    }
    hit.count += 1;
    return hit.count > max;
  };
}
