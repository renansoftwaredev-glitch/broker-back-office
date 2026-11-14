import { formatDateTime } from "@/lib/format";
import { CLASS_LABELS, VALUE_LABELS, vaultActor } from "./files";

// The vault access log screen (Funding Task 36, FR58), a row in words: when (the client's time zone), who, what (the item's class or kind
// in plain words and its number, never a file name or a value), where (the deal or contact it belongs to: a document's number restarts per
// deal or contact, fix round 1 M1), the action (a refusal with why) and the reason given. Pure.

export type AccessLogRow = {
  id: number;
  created_at: string;
  user_id: string | null;
  action: string;
  reason: string | null;
  reason_text: string | null;
  refusal: string | null;
  item_kind: string;
  item_class: string | null; // null: the item is no longer on file
  item_number: number | null;
  deal_name: string | null; // the document's deal
  contact_name: string | null; // the item's contact
  source: string | null; // 'partner_portal': a partner's taxpayer ID from their portal (Task 92 C48); null: as user_id says
};

export const ACCESS_WORDS = {
  title: "Vault access log",
  lead: "Each upload, open, download, refusal and disposal of this client's stored documents and numbers, newest first, with who did it and the reason given. What an item holds is never shown here.",
  empty: "Nothing has been stored or opened yet.",
  noMore: "No older entries.",
  documentGone: "A document no longer on file",
  valueGone: "A stored number no longer on file",
  document: "Document",
  value: "Stored number",
  system: "System",
  partnerPortal: "Partner portal",
  noReason: "None given",
  ownRecords: "The business's own records",
  notOnFile: "No longer on file",
  newer: "Newer entries",
  older: "Older entries",
  link: "See the full vault access log",
} as const;

const ACTIONS: Record<string, string> = {
  view: "Opened",
  download: "Downloaded",
  reveal: "Revealed",
  upload: "Uploaded",
  replace: "Replaced",
  dispose: "Disposed of",
  legal_hold: "Legal hold changed",
  confirm: "Confirmed as the partner's", // a partner typed the number already on file (Task 92-6 fix round 1, I1)
  machine_read: "Statement read", // the bank-statement reader read a file a person asked it to (Task F1-3b fix round 1, EN716 M1)
};
const REFUSALS: Record<string, string> = {
  NO_ACCESS: "no vault access",
  STEP_UP: "the authenticator code was needed", // C490 (EN779): once per sign-in, not within 5 minutes
  REASON: "the reason was missing or not accepted",
  DISPOSED: "already disposed of",
  PENDING: "the upload had not finished",
  MALWARE: "the file did not pass the malware check", // grants Task 11 (T11-c)
};
const REASONS: Record<string, string> = {
  review: "Review",
  submission: "Submission to a lender",
  client_request: "Client request",
  other: "Other",
  grant_extraction: "Grant fact extraction", // grants Task 7: the extraction job read a grant document a person linked or chose to read
};

const known = (list: Record<string, string>, key: string | null) => (key !== null && Object.hasOwn(list, key) ? list[key]! : null);

function what(row: AccessLogRow): string {
  const value = row.item_kind === "value";
  if (row.item_class === null || row.item_number === null) return value ? ACCESS_WORDS.valueGone : ACCESS_WORDS.documentGone;
  const name = known(value ? VALUE_LABELS : CLASS_LABELS, row.item_class) ?? (value ? ACCESS_WORDS.value : ACCESS_WORDS.document);
  return `${name} ${row.item_number}`;
}

function where(row: AccessLogRow): string {
  if (row.deal_name) return `Deal: ${row.deal_name}`;
  if (row.contact_name) return `Contact: ${row.contact_name}`;
  return row.item_class === null ? ACCESS_WORDS.notOnFile : ACCESS_WORDS.ownRecords;
}

function action(row: AccessLogRow): string {
  if (row.action === "failed_attempt") return `Refused: ${known(REFUSALS, row.refusal) ?? "not opened"}`;
  if (row.action === "machine_read" && row.reason === "grant_extraction") return "Read by the system"; // not a statement (grants Task 7)
  return known(ACTIONS, row.action) ?? row.action;
}

function reason(row: AccessLogRow): string {
  const label = known(REASONS, row.reason);
  if (label === null) return ACCESS_WORDS.noReason;
  return row.reason_text ? `${label}: ${row.reason_text}` : label;
}

// The rows as the screen shows them. A disposal with no user is the retention schedule's, not the client link's; a partner portal save says so.
export function accessLogRows(rows: AccessLogRow[], emails: Map<string, string>, timeZone: string) {
  return rows.map((row) => ({
    key: row.id,
    when: formatDateTime(row.created_at, timeZone),
    who:
      row.source === "partner_portal"
        ? ACCESS_WORDS.partnerPortal
        : row.user_id === null && row.action === "dispose"
          ? ACCESS_WORDS.system
          : vaultActor(row.user_id, emails),
    what: what(row),
    where: where(row),
    action: action(row),
    reason: reason(row),
  }));
}
