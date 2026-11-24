import { z } from "zod";
import { PLACEHOLDERS, type PlaceholderContext } from "@/lib/automation/placeholders";
import { findSensitive } from "@/lib/funding/sensitive";
import { MAX_SIGNERS } from "./signers";

// Fields on a document's pages (Task 85b), pure, so the field editor, the signer page, the actions, the engine step and the tests share
// them; signing_fields checks the same again. A box is a fraction of the page as it is displayed (after its /Rotate, inside its CropBox),
// from the top-left corner (I20): what a person sees in the editor is where it is drawn.

export const FIELD_KINDS = ["signature", "initials", "name", "date_signed", "text", "checkbox", "number", "dropdown", "radio"] as const;
export type FieldKind = (typeof FIELD_KINDS)[number];
export const FIELD_WORDS: Record<FieldKind, string> = {
  signature: "Signature",
  initials: "Initials",
  name: "Name",
  date_signed: "Date signed",
  text: "Text",
  checkbox: "Checkbox",
  number: "Number",
  dropdown: "Dropdown",
  radio: "Radio group",
};
// filled by the signing itself (the typed or drawn signature, the name, the day); the signer types or ticks the rest (M15)
export const SIGNED_KINDS: readonly FieldKind[] = ["signature", "initials", "name", "date_signed"];
// Task ES-2a (item 10): the kinds the signer fills themselves, each required or optional
export const FILLED_KINDS: readonly FieldKind[] = ["text", "checkbox", "number", "dropdown", "radio"];
// a dropdown and a radio group carry their options: 1 to 20, each 1 to 80 characters, no two the same (signing_fields checks the same)
export const CHOICE_KINDS: readonly FieldKind[] = ["dropdown", "radio"];
export const MAX_OPTIONS = 20; // [A]
// a number as typed: an optional minus, digits, an optional decimal point with digits after it, at most 15 digits; no thousands
// separators (private.signing_number_ok). ES-2a fix round 1 (item 13): and none the database's masking would change (a card's number,
// signing_field_fill's redact_text check), found by the same rules (findSensitive is private.sensitive_kind's twin)
const NUMBER = /^-?[0-9]+(\.[0-9]+)?$/;
export const isNumberValue = (value: string): boolean => NUMBER.test(value) && value.replace(/[-.]/g, "").length <= 15 && findSensitive(value) === null;
// ES-2a fix round 1 (item 6, review R2): every kind but a checkbox prints its value as a line of text, which must fit at 6 pt (MIN_FIT_SIZE):
// a box at least 8 points tall (the first size tried is 0.75 x the height). A checkbox's mark may sit in a smaller box.
export const MIN_TEXT_BOX = 8;
export const tooSmallToPrint = (kind: FieldKind, heightPoints: number): boolean => kind !== "checkbox" && heightPoints < MIN_TEXT_BOX;
export const tooSmallWords = (f: { kind: string; page: number; label?: string | null }): string =>
  `"${fieldName(f)}" is too small to print a line of text. Make it at least ${MIN_TEXT_BOX} points tall (about 3 mm).`;
// ES-2a fix round 1b: and wide enough for one character at 6 pt inside its padding: 8 points (Noto Sans's widest characters, a dash or a
// CJK one, are 6 points), 12 for a typed signature (the script face's widest capitals, Œ and H, are about 9 points). Fix round 2 (I2): a name
// box 72 points (about 1 inch), initials 30 (three wide script capitals, "WWW", are 24.3 points at 6 pt), a date-signed box 61 (the longest
// date, "September 30, 2026", is 56.4 points at 6 pt, plus its padding); a name, initials or typed signature then never refuses, it prints
// smaller, then cut (pdf.ts), and the certificate holds it whole.
const FLOORS: Partial<Record<FieldKind, [number, string]>> = { signature: [12, "one character"], name: [72, "a name"], initials: [30, "initials"], date_signed: [61, "the date"] };
export const minTextWidth = (kind: FieldKind): number => FLOORS[kind]?.[0] ?? MIN_TEXT_BOX;
export const tooNarrowToPrint = (kind: FieldKind, widthPoints: number): boolean => kind !== "checkbox" && widthPoints < minTextWidth(kind);
export const tooNarrowWords = (f: { kind: FieldKind; page: number; label?: string | null }): string =>
  `"${fieldName(f)}" is too narrow to print ${FLOORS[f.kind]?.[1] ?? "one character"}. Make it at least ${minTextWidth(f.kind)} points wide (about ${Math.round((minTextWidth(f.kind) * 25.4) / 72)} mm).`;
export const MAX_FIELDS = 100; // [A]
const MAX_PAGES = 100; // as MAX_PDF_PAGES (pdf.ts, which this file must not import: the editor runs in the browser)

// The values a text field can be filled with from the record when the request is sent (I19); each is a placeholder of PLACEHOLDERS.
export const PREFILL_KEYS = [
  "contact.first_name",
  "contact.last_name",
  "contact.email",
  "opportunity.name",
  "opportunity.value",
  "business.name",
  "business.address",
  "business.phone",
] as const;
export type PrefillKey = (typeof PREFILL_KEYS)[number];

const NO_CONTROL = "Leave out line breaks and special characters";
const CONTROL = /\p{Cc}/u;
const INSIDE = "Keep the field inside the page";
// stored to 5 decimal places (numeric(6,5)); rounding never makes a box spill over the edge
const fifth = (n: number) => Math.round(n * 100_000) / 100_000;
const fraction = z.number("Use a number from 0 to 1").min(0, INSIDE).max(1, INSIDE);

export const fieldSchema = z
  .object({
    signer_position: z.int("Choose who fills it").min(1, "Choose who fills it").max(MAX_SIGNERS, "Choose who fills it"),
    kind: z.enum(FIELD_KINDS, "Choose a kind of field"),
    page: z.int("Choose a page").min(1, "Choose a page").max(MAX_PAGES, "Choose a page"),
    x: fraction,
    y: fraction,
    w: fraction.refine((n) => n > 0, INSIDE),
    h: fraction.refine((n) => n > 0, INSIDE),
    required: z.boolean().default(true),
    label: z.string().trim().max(80, "Use 80 characters or fewer").refine((t) => !CONTROL.test(t), NO_CONTROL).nullish(),
    prefill: z.enum(PREFILL_KEYS, "Choose a value from the list").nullish(),
    options: z
      .array(z.string().trim().min(1, "Leave no option empty").max(80, "Use 80 characters or fewer for each option").refine((t) => !CONTROL.test(t), NO_CONTROL))
      .max(MAX_OPTIONS, `Use at most ${MAX_OPTIONS} options`)
      .refine((list) => new Set(list.map((o) => o.toLowerCase())).size === list.length, "Use each option once")
      .nullish(),
  })
  .refine((f) => fifth(f.x) + fifth(f.w) <= 1 + 1e-9 && fifth(f.y) + fifth(f.h) <= 1 + 1e-9, INSIDE)
  .refine((f) => !f.prefill || f.kind === "text", "Only a text field can be filled in from the record")
  .refine((f) => !CHOICE_KINDS.includes(f.kind) || (f.options?.length ?? 0) > 0, "Give the list at least one option")
  .transform((f) => {
    const x = fifth(f.x);
    const y = fifth(f.y);
    const options = CHOICE_KINDS.includes(f.kind) ? f.options! : null; // only a dropdown or a radio group keeps options
    return { ...f, x, y, w: Math.min(fifth(f.w), fifth(1 - x)), h: Math.min(fifth(f.h), fifth(1 - y)), label: f.label || null, prefill: f.prefill ?? null, options };
  });
export type Field = z.output<typeof fieldSchema>;
export const fieldsSchema = z.array(fieldSchema).max(MAX_FIELDS, `Place at most ${MAX_FIELDS} fields`);

type Placed = { signer_position: number; page: number; x: number | string; y: number | string };

/** A signer's own fields, in reading order: page, then top to bottom, then left to right. */
export function fieldsForSigner<F extends Placed>(fields: readonly F[], position: number): F[] {
  return fields.filter((f) => f.signer_position === position).sort((a, b) => a.page - b.page || Number(a.y) - Number(b.y) || Number(a.x) - Number(b.x));
}

/** A field in words: its label or its kind, and its page ("Initials, page 2"). */
export const fieldName = (f: { kind: string; page: number; label?: string | null }): string =>
  `${f.label?.trim() || FIELD_WORDS[f.kind as FieldKind] || "Field"}, page ${f.page}`;

/**
 * ES-2b fix round 1 (security M2): whether another signer's page shows an entry: a value from the record, or one of a signer who signed.
 * A group mate's entries are written before their signing (signing_field_fill), so they can still change or fail: never shown until then.
 * The signer's own entries are in their form, never in this list.
 */
export const shownToOthers = (f: { value: string | null; prefill: string | null; signer_position: number }, position: number, signed: ReadonlySet<number>): boolean =>
  f.value !== null && (f.prefill !== null || (f.signer_position !== position && signed.has(f.signer_position)));

/** A field's value in words: a ticked box says so (fix round 1, I1). */
export const valueWords = (kind: string, value: string): string => (kind === "checkbox" ? "ticked" : value);

/** The signer's required fields still empty: the fields they fill (FILLED_KINDS; not those filled from the record, nor by signing). */
export function missingRequired(fields: readonly { id: number; kind: string; required: boolean; prefill?: string | null }[], values: Record<number, string | boolean | null | undefined>): number[] {
  return fields
    .filter((f) => FILLED_KINDS.includes(f.kind as FieldKind) && f.required && !f.prefill)
    .filter((f) => {
      const value = values[f.id];
      return value === undefined || value === null || value === false || (typeof value === "string" && value.trim() === "");
    })
    .map((f) => f.id);
}

/** The values the fields' prefill keys take for this record, through the placeholders' own resolvers; a key with no value is left out. */
export function prefillValues(fields: readonly { prefill?: string | null }[], ctx: PlaceholderContext): Record<string, string> {
  const out: Record<string, string> = {};
  for (const key of new Set(fields.map((f) => f.prefill).filter((k): k is string => !!k))) {
    const value = Object.hasOwn(PLACEHOLDERS, key) ? PLACEHOLDERS[key]!.resolve(ctx)?.trim() : undefined;
    if (value) out[key] = value;
  }
  return out;
}

/** The prefill keys of required fields that have no value for this record (the send is refused, naming them). */
export const missingPrefill = (fields: readonly { prefill?: string | null; required: boolean }[], values: Record<string, string>): string[] => [
  ...new Set(fields.filter((f) => f.prefill && f.required && !values[f.prefill]).map((f) => f.prefill!)),
];

/** The signers (positions 1 to n) with no signature field, when there are fields at all (SG010). */
export function signersWithoutSignature(fields: readonly { signer_position: number; kind: string }[], signers: number): number[] {
  if (fields.length === 0) return [];
  return Array.from({ length: signers }, (_, i) => i + 1).filter((p) => !fields.some((f) => f.signer_position === p && f.kind === "signature"));
}

/** Initials from a signed name: the first letter of each word, capitals, at most 5 (signing_complete makes the same). */
export const initialsOf = (name: string): string =>
  Array.from(
    name
      .trim()
      .split(/\s+/)
      .filter(Boolean)
      .map((word) => Array.from(word)[0]!.toUpperCase())
      .join(""),
  )
    .slice(0, 5) // by code points (EN155 N2): never half an astral letter
    .join("");

/** The date signed in the client's time zone, "October 13, 2026" (signing_complete makes the same). */
export const dateSignedText = (at: Date, timeZone: string): string => new Intl.DateTimeFormat("en-US", { dateStyle: "long", timeZone }).format(at);
