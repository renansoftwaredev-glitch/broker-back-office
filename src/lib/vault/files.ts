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

// "bank-statement-2.pdf". The uploaded file's own name is never used. The extension keeps only a-z and 0-9 (at most 8),
// which drops path separators, dots, control and bidi characters; the class must be on the list and n a whole number >= 1.
export function vaultFileName(cls: VaultClass, n: number, ext: string): string {
  const safeExt = ext.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 8);
  if (!(VAULT_CLASSES as readonly string[]).includes(cls) || !Number.isSafeInteger(n) || n < 1 || !safeExt) {
    throw new RangeError("Not a vault file name");
  }
  return `${cls.replaceAll("_", "-")}-${n}.${safeExt}`;
}

function digits(raw: string, min: number, max: number) {
  const value = raw.replace(/[\s-]/g, "");
  return /^[0-9]+$/.test(value) && value.length >= min && value.length <= max ? { value, last4: value.slice(-4) } : null;
}

function pastDate(raw: string) {
  const value = raw.trim();
  try {
    return daysBetween(value, new Date().toISOString().slice(0, 10)) > 0 ? { value, last4: value.slice(0, 4) } : null;
  } catch {
    return null; // not a real YYYY-MM-DD day
  }
}

// The value to seal and the four characters shown masked ("•••• 6789"; the year for a date of birth). null = not valid.
export function normalizeVaultValue(kind: ValueKind, raw: string): { value: string; last4: string } | null {
  switch (kind) {
    case "ssn":
    case "itin":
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
