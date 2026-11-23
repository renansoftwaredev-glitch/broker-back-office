import { ITIN } from "@/lib/funding/itin";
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
  "contract", // Task 84a: a document sent for signature, and its signed copy (no retention date: kept until the client is deleted)
  "grant_evidence", // grants Task 2: a grant upload, bound to its workspace's company (retention from the grant policies, not a period)
] as const;
export type VaultClass = (typeof VAULT_CLASSES)[number];
// The classes the general vault upload and the lender checklist offer. Grant evidence is uploaded only from a grant workspace, which
// binds it to the workspace's company (grants Task 11); a general upload would have no company and no grant retention.
export const OFFERED_CLASSES: readonly VaultClass[] = VAULT_CLASSES.filter((c) => c !== "grant_evidence");

// What each class is called to staff and clients; lives here, not in the upload form, so pure code (lender matching) can use it too.
export const CLASS_LABELS: Record<VaultClass, string> = {
  identity: "ID document",
  bank_statement: "Bank statement",
  tax_return: "Tax return",
  credit_report: "Credit report",
  business_document: "Business document",
  funding_confirmation: "Funding confirmation",
  lender_disclosure: "Lender disclosure",
  broker_file: "Broker file",
  croa_document: "Credit repair contract",
  dispute_letter: "Dispute letter",
  consent_record: "Consent record",
  lender_agreement: "Lender agreement",
  broker_kit: "Broker kit",
  contract: "Contract",
  grant_evidence: "Grant evidence",
};

// The classes a client is asked to upload through a document link (Task 13); the others are staff's own records.
export const LINK_CLASSES = ["identity", "bank_statement", "tax_return", "credit_report", "business_document", "dispute_letter"] as const;

// The class a requested document gets from its title (FC34); staff can change it.
export function classForTitle(title: string): VaultClass {
  if (/bank statements?/i.test(title)) return "bank_statement";
  if (/\bID\b/.test(title)) return "identity";
  if (/tax returns?/i.test(title)) return "tax_return";
  if (/credit reports?/i.test(title)) return "credit_report";
  return "business_document";
}

// A stage checklist's "Collect …" items as the documents a link offers to ask for: the words after "collect", each with its class. An item
// that applies only sometimes ("SBA deal: collect …") keeps its condition and starts unticked.
export function checklistRequests(titles: string[]): { title: string; class: VaultClass; checked: boolean }[] {
  return titles.flatMap((item) => {
    const match = /^(?:(.+?): )?collect (.+)$/i.exec(item.trim());
    if (!match) return [];
    const [, condition, what = ""] = match;
    const title = condition ? `${condition}: ${what}` : what.charAt(0).toUpperCase() + what.slice(1);
    return [{ title, class: classForTitle(title), checked: !condition }];
  });
}

export const VALUE_KINDS = ["ssn", "itin", "ein", "dob", "account_number"] as const;
export type ValueKind = (typeof VALUE_KINDS)[number];
// What each kind of number is called (the vault panel, the lender packages).
export const VALUE_LABELS: Record<ValueKind, string> = { ssn: "SSN", itin: "ITIN", ein: "EIN", dob: "Date of birth", account_number: "Account number" };

// Who uploaded or opened a vault item, in words: a team member's email; "Client link" for no user (the document link; the access log
// names the partner portal from its source); "Former team
// member" for a user no longer on the team, or one whose email could not be read (`||`: an empty email is no name). Never blank.
export const vaultActor = (userId: string | null, emails: Map<string, string>): string =>
  userId === null ? "Client link" : emails.get(userId) || "Former team member";

export const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
// The general vault's uploads and the client links' (vault_document_begin, link_document_begin): never a DOCX.
export const UPLOAD_TYPES = { "application/pdf": "pdf", "image/jpeg": "jpg", "image/png": "png", "image/heic": "heic" } as const;
// A grant upload's (grants Task 11, ruling T11-b; grant_document_begin): the two types its facts are read from.
export const GRANT_UPLOAD_TYPES = { "application/pdf": "pdf", [DOCX]: "docx" } as const;

const ascii = (text: string) => Array.from(text, (c) => c.charCodeAt(0));
const PDF = ascii("%PDF-");
const JPEG = [0xff, 0xd8, 0xff];
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const FTYP = ascii("ftyp");
const HEIC_BRANDS = ["heic", "heix", "hevc", "hevx", "mif1", "msf1"].map(ascii);
const ZIP = [0x50, 0x4b, 0x03, 0x04];
const has = (head: Uint8Array, magic: number[], at = 0) => magic.every((b, i) => head[at + i] === b);

// The upload's type from its first bytes (16 are enough), never from its name or the browser's MIME guess. A DOCX is a zip, so its
// header counts only when the upload is declared a DOCX: a zip never passes as any other type (what it holds is checked when its text is read).
export function sniffType(head: Uint8Array, declared?: string): keyof typeof UPLOAD_TYPES | typeof DOCX | null {
  if (has(head, PDF)) return "application/pdf";
  if (has(head, JPEG)) return "image/jpeg";
  if (has(head, PNG)) return "image/png";
  if (has(head, FTYP, 4) && HEIC_BRANDS.some((brand) => has(head, brand, 8))) return "image/heic";
  if (declared === DOCX && has(head, ZIP)) return DOCX;
  return null;
}

// The type the browser says a file is, for sniffType's DOCX rule: a DOCX sent with no type (Windows without Office) is declared by its
// .docx name. Its bytes must still be a zip, and the extraction's [Content_Types] check is the real gate (grants Task 11 fix round 1). The
// name never stands in for any other type.
export const declaredType = (file: { type: string; name: string }): string => file.type || (/\.docx$/i.test(file.name) ? DOCX : "");

// A dispute letter (text/plain, FC49) has no magic bytes: it must be valid UTF-8 with no control character but tab, LF and CR, and
// no bidi embedding, override or isolate (U+202A-202E, U+2066-2069), which can make printed text read differently from what it says.
// Zero-width joiners and non-joiners (emoji, Persian) stay.
export function isPlainText(bytes: Uint8Array): boolean {
  try {
    return !/(?![\t\n\r])\p{Cc}|[\u202a-\u202e\u2066-\u2069]/u.test(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    return false; // not valid UTF-8
  }
}

// Task SEC-1: a file opened from the vault, checked again after unsealing: the extension of what its bytes are when that is the type its
// row names (the upload's own check, sniffType or isPlainText), else null, and the file is not handed over. A grant DOCX passes only when
// its row names a DOCX (sniffType's rule, grants Task 11).
export function openedType(bytes: Uint8Array, mime: string): string | null {
  const real = sniffType(bytes.subarray(0, 16), mime) ?? (isPlainText(bytes) ? "text/plain" : null);
  if (real === null || real !== mime) return null;
  return real === "text/plain" ? "txt" : real === DOCX ? GRANT_UPLOAD_TYPES[DOCX] : UPLOAD_TYPES[real];
}

const FILE_EXTENSIONS: readonly string[] = [...Object.values(UPLOAD_TYPES), "docx", "txt"];

// "bank-statement-2.pdf". The uploaded file's own name is never used: the class must be on the list, n a whole number >= 1
// and the extension exactly one of FILE_EXTENSIONS, so no path, dot, control or bidi character can reach the name.
export function vaultFileName(cls: VaultClass, n: number, ext: string): string {
  if (!(VAULT_CLASSES as readonly string[]).includes(cls) || !Number.isSafeInteger(n) || n < 1 || !FILE_EXTENSIONS.includes(ext)) {
    throw new RangeError("Not a vault file name");
  }
  return `${cls.replaceAll("_", "-")}-${n}.${ext}`;
}

// The context a vault item is sealed under (ruling FR19), passed on both sides of every seal, so a blob opens only on its own row: a
// document by its id and class; a value by its client, contact ("" for the broker's own value) and kind, its unique key, because the
// server seals a value before its row, and so its id, exists. vault_open returns these fields.
const utf8 = (text: string) => new TextEncoder().encode(text);
function rowId(id: number): number {
  if (!Number.isSafeInteger(id) || id < 1) throw new RangeError("Not a vault row id");
  return id;
}
export const documentContext = (id: number, cls: VaultClass): Uint8Array => utf8(`document:${rowId(id)}:${cls}`);
export const valueContext = (clientId: number, contactId: number | null, kind: ValueKind): Uint8Array =>
  utf8(`value:${rowId(clientId)}:${contactId === null ? "" : rowId(contactId)}:${kind}`);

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

// Nine digits SSA could have issued: never area 000, 666 or 900-999, group 00 or serial 0000 (Task 92 C44; as sensitive_kind in SQL).
const SSN = /^(?!000|666|9)[0-9]{3}(?!00)[0-9]{2}(?!0000)[0-9]{4}$/;
/** Nine digits (spaces and dashes aside): an SSN refused with nine digits has the wrong shape, not the wrong length (Task 92-6 m2). */
export const nineDigits = (raw: string) => /^[0-9]{9}$/.test(raw.replace(/[\s-]/g, ""));

// The value to seal and what shows masked: the last four digits ("•••• 6789"), "" for a number under 8 digits, the year for
// a date of birth. null = not valid.
export function normalizeVaultValue(kind: ValueKind, raw: string): { value: string; last4: string } | null {
  switch (kind) {
    case "itin":
      return digits(raw, 9, 9, ITIN);
    case "ssn":
      return digits(raw, 9, 9, SSN);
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
