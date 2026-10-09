import { daysBetween } from "@/lib/time";

// Vault lists and checks, pure, so the browser and the server use the same ones.

export const VAULT_CLASSES = [
  "identity",
  "bank_statement",
  "tax_return",
  "credit_report",
  "business_document",
  "funding_confirmation",
  "lender_disclosure",
  "broker_file",
  "croa_document",
  "dispute_letter",
  "consent_record",
  "lender_agreement",
  "broker_kit",
] as const;
export type VaultClass = (typeof VAULT_CLASSES)[number];

export const VALUE_KINDS = ["ssn", "itin", "ein", "dob", "account_number"] as const;
export type ValueKind = (typeof VALUE_KINDS)[number];

export const UPLOAD_TYPES = { "application/pdf": "pdf", "image/jpeg": "jpg", "image/png": "png", "image/heic": "heic" } as const;

const ascii = (text: string) => Array.from(text, (c) => c.charCodeAt(0));
const PDF = ascii("%PDF-");
const JPEG = [0xff, 0xd8, 0xff];
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const FTYP = ascii("ftyp");
const HEIC_BRANDS = ["heic", "heix", "hevc", "hevx", "mif1", "msf1"].map(ascii);
const has = (head: Uint8Array, magic: number[], at = 0) => magic.every((b, i) => head[at + i] === b);

// The upload's type from its first bytes (16 are enough), never from its name or the browser's MIME guess.
export function sniffType(head: Uint8Array): keyof typeof UPLOAD_TYPES | null {
  if (has(head, PDF)) return "application/pdf";
  if (has(head, JPEG)) return "image/jpeg";
  if (has(head, PNG)) return "image/png";
  if (has(head, FTYP, 4) && HEIC_BRANDS.some((brand) => has(head, brand, 8))) return "image/heic";
  return null;
}

// A dispute letter (text/plain, FC49) has no magic bytes: it must be valid UTF-8 with no control character but tab, LF and CR.
export function isPlainText(bytes: Uint8Array): boolean {
  try {
    return !/(?![\t\n\r])\p{Cc}/u.test(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    return false; // not valid UTF-8
  }
}

const FILE_EXTENSIONS: readonly string[] = [...Object.values(UPLOAD_TYPES), "txt"];

// "bank-statement-2.pdf". The uploaded file's own name is never used: the class must be on the list, n a whole number >= 1
// and the extension exactly one of FILE_EXTENSIONS, so no path, dot, control or bidi character can reach the name.
export function vaultFileName(cls: VaultClass, n: number, ext: string): string {
  if (!(VAULT_CLASSES as readonly string[]).includes(cls) || !Number.isSafeInteger(n) || n < 1 || !FILE_EXTENSIONS.includes(ext)) {
    throw new RangeError("Not a vault file name");
  }
  return `${cls.replaceAll("_", "-")}-${n}.${ext}`;
}

// ITIN shape of ruling FR9 (the same rule as src/lib/funding/sensitive.ts): area 9xx, group 50-65, 70-88, 90-92 or 94-99.
const ITIN = /^9\d\d(?:5\d|6[0-5]|7\d|8[0-8]|9[0-2]|9[4-9])\d{4}$/;

// Under 8 digits the last four would show half the number or all of it, so no digit is shown ("").
function digits(raw: string, min: number, max: number, shape = /^[0-9]+$/) {
  const value = raw.replace(/[\s-]/g, "");
  if (!shape.test(value) || value.length < min || value.length > max) return null;
  return { value, last4: value.length >= 8 ? value.slice(-4) : "" };
}

function pastDate(raw: string) {
  const value = raw.trim();
  try {
    const ok = value >= "1900-01-01" && daysBetween(value, new Date().toISOString().slice(0, 10)) > 0;
    return ok ? { value, last4: value.slice(0, 4) } : null;
  } catch {
    return null; // not a real YYYY-MM-DD day
  }
}

// The value to seal and what shows masked: the last four digits ("•••• 6789"), "" for a number under 8 digits, the year for
// a date of birth. null = not valid.
export function normalizeVaultValue(kind: ValueKind, raw: string): { value: string; last4: string } | null {
  switch (kind) {
    case "itin":
      return digits(raw, 9, 9, ITIN);
    case "ssn":
    case "ein":
      return digits(raw, 9, 9);
    case "account_number":
      return digits(raw, 4, 17);
    case "dob":
      return pastDate(raw);
    default:
      return null;
  }
}
