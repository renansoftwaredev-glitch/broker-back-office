import type { SegmentFilter } from "@/lib/segments/schema";

const BUILT_IN: Record<string, string> = { email: "Email", phone: "Phone", source: "Source", tags: "Tags", created_at: "Created" };
const days = (n: unknown) => `${n} ${n === 1 ? "day" : "days"}`;

// A pack's saved filter as plain words. `customLabels` maps a custom field key to its label, so
// "custom.membership_renewal_date" reads as "Plan renewal date". A field the pack does not label stays as stored.
export function describeFilter(filter: SegmentFilter, customLabels: ReadonlyMap<string, string>): string {
  if (filter.all.length === 0) return "Every contact";
  return filter.all
    .map(({ field, op, value }) => {
      const name = field.startsWith("custom.") ? (customLabels.get(field.slice("custom.".length)) ?? field) : (BUILT_IN[field] ?? field);
      switch (op) {
        case "eq": return `${name} is ${value}`;
        case "neq": return `${name} is not ${value}`;
        case "contains": return `${name} include ${value}`; // only valid for tags
        case "gte": return `${name} is at least ${value}`;
        case "lte": return `${name} is at most ${value}`;
        case "older_than_days": return `${name} is older than ${days(value)}`;
        case "newer_than_days": return `${name} is newer than ${days(value)}`;
        case "is_empty": return `${name} is empty`;
        case "not_empty": return `${name} is not filled in`;
      }
    })
    .join(" and ");
}
