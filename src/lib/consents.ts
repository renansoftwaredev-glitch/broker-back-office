type ConsentRow = { id: number; channel: string; purpose: string; captured_at: string };

// Consent history is append-only; the newest row for a channel and purpose is the one in force (spec section 5).
// "Newest" is the later captured_at, then the higher id. Rows may come in any order; the result keeps the order in
// which each channel and purpose first appears.
export function consentsInForce<T extends ConsentRow>(rows: T[]): T[] {
  const newest = new Map<string, T>();
  const later = (a: T, b: T) => Date.parse(a.captured_at) - Date.parse(b.captured_at) || a.id - b.id;
  for (const row of rows) {
    const key = `${row.channel}/${row.purpose}`;
    const current = newest.get(key);
    if (!current || later(row, current) > 0) newest.set(key, row);
  }
  return [...newest.values()];
}
