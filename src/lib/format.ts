// No phone code here: formatPhone, contactName and formatCustomValue are in src/lib/contacts/phone.ts, so the pages that only format money,
// counts and dates do not bundle libphonenumber.

/** A whole number with thousands separators: 1,234. */
export const formatCount = (n: number) => n.toLocaleString("en-US");

export const formatMoney = (cents: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(cents / 100);

// In the client's own time zone, which is the one its customers and appointments live in.
export const formatDateTime = (iso: string, timeZone: string) =>
  new Intl.DateTimeFormat("en-US", { year: "numeric", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short", timeZone }).format(
    new Date(iso),
  );

// A stage_change activity ({from_stage_id, to_stage_id}) as a sentence, led by the deal's name when it is given.
// Stage names are looked up by id; a stage that has since been deleted is left out.
export function stageChangeText(body: unknown, names: ReadonlyMap<number, string>, deal?: string): string {
  const fields = typeof body === "object" && body !== null && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
  const name = (key: string) => (typeof fields[key] === "number" ? names.get(fields[key]) : undefined);
  const [from, to] = [name("from_stage_id"), name("to_stage_id")];
  const sentence = from && to ? `Moved from ${from} to ${to}` : to ? `Moved to ${to}` : "The opportunity moved to another stage.";
  return deal ? `${deal}: ${sentence}` : sentence;
}
