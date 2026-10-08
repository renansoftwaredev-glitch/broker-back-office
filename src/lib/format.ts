import { parsePhoneNumberFromString } from "libphonenumber-js";

// A stored E.164 number as people write it: (212) 456-7890 for US numbers, +44 20 7946 0958 for the rest.
export function formatPhone(e164: string | null): string {
  if (!e164) return "";
  const phone = parsePhoneNumberFromString(e164);
  if (!phone) return e164;
  return phone.country === "US" ? phone.formatNational() : phone.formatInternational();
}

type Named = { first_name: string | null; last_name: string | null; email: string | null; phone: string | null };

export const contactName = (c: Named) =>
  [c.first_name, c.last_name].filter(Boolean).join(" ") || c.email || formatPhone(c.phone) || "Unnamed contact";

/** A whole number with thousands separators: 1,234. */
export const formatCount = (n: number) => n.toLocaleString("en-US");

export const formatMoney = (cents: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(cents / 100);

// In the client's own time zone, which is the one its customers and appointments live in.
export const formatDateTime = (iso: string, timeZone: string) =>
  new Intl.DateTimeFormat("en-US", { year: "numeric", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short", timeZone }).format(
    new Date(iso),
  );

// A stored custom value as text. Money is stored as integer cents; everything else prints as stored.
export function formatCustomValue(type: string, value: unknown): string {
  if (value == null || value === "" || (typeof value === "object" && !Array.isArray(value))) return "";
  if (Array.isArray(value)) return value.join(", ");
  if (type === "money" && typeof value === "number") return formatMoney(value);
  if (type === "boolean") return value === true ? "Yes" : value === false ? "No" : String(value);
  if (type === "phone" && typeof value === "string") return formatPhone(value);
  return String(value);
}

// A stage_change activity ({from_stage_id, to_stage_id}) as a sentence, led by the deal's name when it is given.
// Stage names are looked up by id; a stage that has since been deleted is left out.
export function stageChangeText(body: unknown, names: ReadonlyMap<number, string>, deal?: string): string {
  const fields = typeof body === "object" && body !== null && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
  const name = (key: string) => (typeof fields[key] === "number" ? names.get(fields[key]) : undefined);
  const [from, to] = [name("from_stage_id"), name("to_stage_id")];
  const sentence = from && to ? `Moved from ${from} to ${to}` : to ? `Moved to ${to}` : "The opportunity moved to another stage.";
  return deal ? `${deal}: ${sentence}` : sentence;
}
