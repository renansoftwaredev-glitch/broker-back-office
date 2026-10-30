// The placeholder registry: the {{values}} a step's text can hold, and the one function that fills them in.
// No server imports: the builder (a client component) reads this file too.
import { formatMoney } from "@/lib/money";

export type PlaceholderContext = {
  client: { name: string; timezone: string; booking_url: string | null; review_url: string | null };
  location: { phone: string | null; address: string | null } | null; // the client's first location
  // last_name and email are read when a text names them (Task 85b's signing fields fill them too)
  contact: { first_name: string | null; last_name?: string | null; email?: string | null } | null;
  // the run's deal (Task 85b), read when a text names one of its values
  opportunity?: { name: string | null; value_cents: number | null } | null;
  // Task R5c-3: `video`, where a video booking happens (booking/words.ts videoWords), read when a text names {{appointment.video}}
  appointment: { starts_at: string; video?: string | null } | null;
  invoice: { hosted_url: string | null; number?: string | null } | null;
  estimate?: { number: string | null } | null; // Task 36: the run's estimate, read when a text names one of its values
  owner: { name: string | null } | null;
  drafts: Record<string, string>; // an earlier ai_draft's output, by name
  event: Record<string, string>; // the values the trigger's event carried, copied into the run at start
  vars: Record<string, string>; // values earlier steps wrote (invoice.pay_link reads vars.pay_link)
  // the run's contact's own public links (Task 21), made by the engine only when a text asks for them; the builder has none
  // Task R5b-3: the run's appointment's reschedule and cancel links (/b/reschedule/, /b/cancel/), made only when a text asks for them
  links?: { review: string | null; unsubscribe: string | null; invoice?: string | null; estimate?: string | null; reschedule?: string | null; cancel?: string | null };
};

export type Placeholder = { label: string; resolve(ctx: PlaceholderContext): string | null };

// "Tue, Oct 13 at 9:00 AM" in the client's zone. The parts are joined here, because the runtime's own pattern puts a comma before the time
// and (in newer locale data) a non-breaking space before AM.
function when(startsAt: string, timeZone: string): string | null {
  const at = new Date(startsAt);
  if (Number.isNaN(at.getTime())) return null;
  try {
    const parts = Object.fromEntries(
      new Intl.DateTimeFormat("en-US", { timeZone, weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", hour12: true }).formatToParts(at).map((part) => [part.type, part.value]),
    );
    return `${parts.weekday}, ${parts.month} ${parts.day} at ${parts.hour}:${parts.minute} ${parts.dayPeriod}`;
  } catch {
    return null; // a time zone the runtime does not know
  }
}

/** Task 100 fix round 1 (I6): a Yelp address (yelp.com, m.yelp.com, yelp.ca, yelp.co.uk, …). Yelp asks businesses never to ask for reviews
 *  (S34), so no message asks for one: it is refused as the review link, and a review link saved before is never sent. */
export function isYelpUrl(url: string | null | undefined): boolean {
  if (!url) return false;
  try {
    return new URL(url.trim()).hostname.toLowerCase().split(".").includes("yelp");
  } catch {
    return false;
  }
}
const reviewUrl = (ctx: PlaceholderContext) => (isYelpUrl(ctx.client.review_url) ? null : ctx.client.review_url);

// The brand kit (1b) adds keys here and changes nothing else.
export const PLACEHOLDERS: Record<string, Placeholder> = {
  "business.name": { label: "Business name", resolve: (ctx) => ctx.client.name },
  "business.phone": { label: "Business phone", resolve: (ctx) => ctx.location?.phone ?? null },
  "business.address": { label: "Business address", resolve: (ctx) => ctx.location?.address ?? null },
  "business.timezone": { label: "Business time zone", resolve: (ctx) => ctx.client.timezone },
  "business.booking_link": { label: "Booking link", resolve: (ctx) => ctx.client.booking_url },
  "business.review_link": { label: "Review link", resolve: reviewUrl },
  "contact.first_name": { label: "Contact first name", resolve: (ctx) => ctx.contact?.first_name ?? null },
  // Task 85b (I19): the values a signing field can be filled with, usable in any text too
  "contact.last_name": { label: "Contact last name", resolve: (ctx) => ctx.contact?.last_name ?? null },
  "contact.email": { label: "Contact email", resolve: (ctx) => ctx.contact?.email ?? null },
  "opportunity.name": { label: "Deal name", resolve: (ctx) => ctx.opportunity?.name ?? null },
  "opportunity.value": { label: "Deal value", resolve: (ctx) => (ctx.opportunity?.value_cents == null ? null : formatMoney(ctx.opportunity.value_cents)) },
  "appointment.when": { label: "Appointment date and time", resolve: (ctx) => (ctx.appointment ? when(ctx.appointment.starts_at, ctx.client.timezone) : null) },
  // Task R5b-3: the appointment's own reschedule and cancel pages (the calendar's policy applies there)
  "appointment.reschedule_link": { label: "Reschedule link", resolve: (ctx) => ctx.links?.reschedule ?? null },
  "appointment.cancel_link": { label: "Cancel link", resolve: (ctx) => ctx.links?.cancel ?? null },
  // Task R5c-3 (D22, C245): a video booking's Google Meet link, else its calendar's meeting link (a prospecting calendar's adds "or call us
  // at" the business's number); its sentence or line is left out for a booking with neither
  "appointment.video": { label: "Video call link", resolve: (ctx) => ctx.appointment?.video ?? null },
  "invoice.pay_link": { label: "Invoice payment link", resolve: (ctx) => ctx.vars.pay_link ?? ctx.invoice?.hosted_url ?? null },
  "invoice.number": { label: "Invoice number", resolve: (ctx) => ctx.invoice?.number ?? null }, // Task 26: the chaser names the invoice
  // Task 34a carry (34b): the invoice's own page (/i/), with its lines and the Pay button when the provider hosts one; it works under Manual
  "invoice.link": { label: "Invoice page link", resolve: (ctx) => ctx.links?.invoice ?? null },
  // Task 36: the run's estimate's number and its own page (/e/), where the customer accepts or declines it
  "estimate.number": { label: "Estimate number", resolve: (ctx) => ctx.estimate?.number ?? null },
  "estimate.link": { label: "Estimate page link", resolve: (ctx) => ctx.links?.estimate ?? null },
  // Task 21: the review link that counts the click (a "Leave a review" goal), then goes on to the client's review page; it needs that page
  "review.link": { label: "Tracked review link", resolve: (ctx) => (reviewUrl(ctx) ? (ctx.links?.review ?? null) : null) },
  "unsubscribe.link": { label: "Unsubscribe link", resolve: (ctx) => ctx.links?.unsubscribe ?? null },
};

// Rendered but not offered to authors (EN42): members have no display names yet, so {{owner.name}} would always be empty. Publishing
// refuses it as an unknown value; a version that already holds it renders it, and with no name the step fails closed (MISSING_VALUE).
const RENDER_ONLY: Record<string, Placeholder> = {
  "owner.name": { label: "Owner name", resolve: (ctx) => ctx.owner?.name ?? null },
};

// The two families whose names are not fixed: {{draft.<name>}} and {{event.<name>}}.
const FAMILIES = ["draft", "event"] as const;
export function placeholderFamily(key: string): { family: (typeof FAMILIES)[number]; name: string } | null {
  for (const family of FAMILIES) if (key.startsWith(`${family}.`) && key.length > family.length + 1) return { family, name: key.slice(family.length + 1) };
  return null;
}

// Anything between {{ and }}, so a malformed one such as {{}} is found (and refused) instead of going out as typed.
const PLACEHOLDER = /\{\{([^{}]*)\}\}/g;

// Each key once, in the order first seen.
export const placeholderKeys = (text: string): string[] => [...new Set([...text.matchAll(PLACEHOLDER)].map((match) => (match[1] ?? "").trim()))];

// The first "{{" or "}}" left once the well-formed placeholders are taken out, with the text after it up to the next space (at most 40
// characters), or null. "Hi {{contact.first_name}," and "{{contact.{{business.name}}}}" would otherwise go out with their braces.
export function strayBraces(text: string): string | null {
  const rest = text.replace(PLACEHOLDER, (match) => " ".repeat(match.length)); // blanked, so positions still match `text`
  const at = rest.search(/\{\{|\}\}/);
  return at < 0 ? null : (text.slice(at).split(/\s/)[0] ?? "").slice(0, 40);
}

// undefined: not a placeholder. null: a placeholder with no value in this context.
function lookup(key: string, ctx: PlaceholderContext): string | null | undefined {
  if (Object.hasOwn(PLACEHOLDERS, key)) return PLACEHOLDERS[key]?.resolve(ctx) ?? null;
  if (Object.hasOwn(RENDER_ONLY, key)) return RENDER_ONLY[key]?.resolve(ctx) ?? null;
  const family = placeholderFamily(key);
  if (!family) return undefined;
  const values = family.family === "draft" ? ctx.drafts : ctx.event;
  return Object.hasOwn(values, family.name) ? (values[family.name] ?? null) : null;
}

// Task 26 review M8 (carried to Task 34a): the sentence that holds {{invoice.pay_link}}, taken out, for an invoice with no payment link
// (Manual makes none), so a reminder still goes, without the link. A sentence starts after the previous ". ", "! ", "? " or line break
// and ends at the next one or at the end of the line; a line left empty goes with it. Task C200 (EN408): the same for a change link the
// appointment does not offer now (the engine gives one only while that change is open).
function dropSentence(text: string, key: RegExp): string {
  const lines = text.split("\n").flatMap((line) => {
    if (!key.test(line)) return [line];
    const kept = line.split(/(?<=[.!?])\s+/).filter((sentence) => !key.test(sentence)).join(" ");
    return kept.trim() ? [kept] : [];
  });
  return lines.join("\n").replace(/\n{3,}/g, "\n\n").replace(/^\n+|\n+$/g, "");
}
const DROPPED_WHEN_EMPTY = ["invoice.pay_link", "appointment.reschedule_link", "appointment.cancel_link", "appointment.video"].map((key) => ({
  key,
  pattern: new RegExp(`\\{\\{\\s*${key.replace(".", "\\.")}\\s*\\}\\}`),
}));

// The author's text comes back exactly as typed apart from the placeholders (never trimmed). A placeholder whose value is empty or only
// spaces fails the whole text, so nothing ever sends "Hi ,". Braces that do not make a value fail it as UNKNOWN_PLACEHOLDER (the broken
// piece is the key), judged first; after that the first problem in the text is the one reported.
export function renderText(text: string, ctx: PlaceholderContext): { ok: true; text: string } | { ok: false; code: "MISSING_VALUE" | "UNKNOWN_PLACEHOLDER"; key: string } {
  const stray = strayBraces(text);
  if (stray !== null) return { ok: false, code: "UNKNOWN_PLACEHOLDER", key: stray };
  // M8: no payment link (Manual), no sentence about one; C200: no change open, no sentence about it
  for (const { key, pattern } of DROPPED_WHEN_EMPTY) if (pattern.test(text) && !lookup(key, ctx)?.trim()) text = dropSentence(text, pattern);
  let failure: { ok: false; code: "MISSING_VALUE" | "UNKNOWN_PLACEHOLDER"; key: string } | undefined;
  // A function replacement, so a value holding "$&" is not read as a replacement pattern.
  const rendered = text.replace(PLACEHOLDER, (_match, inner: string) => {
    if (failure) return "";
    const key = inner.trim();
    const value = lookup(key, ctx);
    if (value === undefined) failure = { ok: false, code: "UNKNOWN_PLACEHOLDER", key };
    else if (value === null || value.trim() === "") failure = { ok: false, code: "MISSING_VALUE", key };
    else return value;
    return "";
  });
  return failure ?? { ok: true, text: rendered };
}
