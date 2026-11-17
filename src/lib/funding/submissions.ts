// The words and contents of the matching panel, the per-lender packages and the send log on a funding deal (Funding Task 24, spec §5.4,
// §5.5). Pure: the deal page and its panels import it. Every fixed string passes claimProblems (tests). A status, a channel or a vault
// class never reaches the screen as its code; a vault number reaches it only masked (its last 4), until Reveal opens it with a reason.
import { contactName, formatCustomValue, formatPhone } from "@/lib/contacts/phone";
import { plural } from "@/lib/format";
import { isRecord } from "@/lib/record";
import { CLASS_LABELS, VALUE_LABELS, type ValueKind, type VaultClass } from "@/lib/vault/files";
import { CLOSED_STATUSES } from "./deal-facts";
import { type Criteria, type LenderMatch, nextAfterDecline } from "./match";

export const SUBMISSION_STATUS_WORDS: Record<string, string> = {
  packaged: "Packaged, not sent yet",
  submitted: "Submitted",
  acknowledged: "Acknowledged by the lender",
  in_underwriting: "In underwriting",
  stips_requested: "Conditions requested",
  offer: "Offer received",
  declined: "Declined",
  accepted: "Offer accepted",
  funded: "Funded",
  withdrawn: "Withdrawn",
};
export const statusWords = (status: string) => SUBMISSION_STATUS_WORDS[status] ?? "Status not known";

// FR46, as submission_set_status allows it: withdrawn from packaged up to conditions requested, and final.
export const WITHDRAWABLE: readonly string[] = ["packaged", "submitted", "acknowledged", "in_underwriting", "stips_requested"];

// A package goes by the lender's portal or by email from the person's own mailbox; an API submission is not offered (spec §2: no lender
// API is verified, DL §3.1).
export const PACKAGE_CHANNELS = ["portal", "email"] as const;
export type PackageChannel = (typeof PACKAGE_CHANNELS)[number];
export const PACKAGE_CHANNEL_LABELS: Record<PackageChannel, string> = { portal: "Lender portal", email: "Email" };
export const channelWords = (channel: string) => PACKAGE_CHANNEL_LABELS[channel as PackageChannel] ?? "Another channel";

// Card products need one application authorization per issuer (package_check), so their package names the issuer.
export const CARD_PRODUCTS: readonly string[] = ["Business credit card", "0% card"];

// The vault classes a lender reads: what a client gives through the document link, apart from dispute letters.
const LENDER_CLASSES: readonly VaultClass[] = ["identity", "bank_statement", "tax_return", "credit_report", "business_document"];

export const MATCH_WORDS = {
  heading: "Which lenders fit",
  lead: "Each lender's stated rules, checked against this deal's fields. A fit is not a decision: the lender decides.",
  fits: "Fits",
  unknown: "Unknown",
  excluded: "Excluded",
  none: "None.",
  meets: "Meets",
  missing: "Missing",
  onlyUnchecked: "Only rules this page cannot check are entered",
  next: "Next lenders that fit",
  nextNone: "No other lender fits yet.",
  declined: "Declined this deal",
  open: "Open submission",
  noProduct: "Choose the deal's product first: lenders and packages are per product.",
  channel: "How it goes to the lender",
  issuer: "Card issuer",
  issuerHint: "One package per issuer.",
  stacking: "Stacking",
  acknowledge: "I acknowledge",
} as const;

const AND = new Intl.ListFormat("en-US", { type: "conjunction" });

// F2-2b (F-2 spec §9.3): several lenders in one press, from each row's Send to box and the bar under the list, its dialog and its result
export const SEND_WORDS = {
  sendTo: "Send to",
  pick: "Tick Send to on each lender that should get this file, then package them in one press.",
  goesTo: (names: string[]) => `Goes to ${AND.format(names)}.`,
  press: (n: number) => `Package for ${plural(n, "lender")}`,
  product: (product: string) => `Product: ${product}`,
  lead: "Each lender gets a package of its own. Choose how each one goes; nothing is sent from here.",
  others: (name: string) => `${name} bans double funding and this file is going to other lenders too`,
  ackNeeded: "Tick I acknowledge to package with the stacking above.",
  package: "Package",
  made: (made: number, of: number) => `Packaged for ${made} of ${of}`,
  notPackaged: "not packaged",
  next: "Send each package from your mailbox or the lender's portal, then press Mark submitted on its row.",
  // fix round 1 (EN890, M2): the task sentence only after the check's own problems (package_check adds a task for each)
  tasks: "Each missing item is also a task on this deal.",
  again: "Clear it, then package that lender again.",
  alreadyOpen: "This lender already has a package open on this deal. Find it in its row.",
  close: "Done",
  // F2-J (ruling EN941, 2): the consent is read before the press, so a lender the client has not allowed is never checked
  notAllowed: "The client has not allowed us to send the application to this lender yet.",
  waiting: (first: string, names: string[]) => `${first ? first.charAt(0).toUpperCase() + first.slice(1) : "The client"} has not allowed these lenders yet: ${AND.format(names)}.`,
  checking: "Checking which lenders the client has allowed…",
} as const;

// F1-6a: the deal page's ranked list of the lenders you have joined (lender-match-panel.tsx)
export const JOINED_WORDS = {
  list: "Lenders you have joined",
  none: "No lender you have joined is listed for this deal yet.",
  only: "Only lenders you have joined are listed.",
  programs: "See the programs to join",
  others: (n: number) => `Lenders you have not joined yet (${n})`,
  notSent: "Not sent",
  out: "Out",
  // fix round 1 (EN654 (f)): each lender's submissions fold into its row
  answer: "Answer, conditions, withdraw",
  send: "Send the package",
  openConditions: (n: number) => `${n} open`,
  otherSubmissions: "Other submissions",
  otherLead: "Submissions to lenders that are no longer in the list above (paused, or not joined).",
} as const;

export const PACKAGE_WORDS = {
  heading: "Submissions",
  empty: "No submissions on this deal yet. Package one from the lenders that fit.",
  open: "Open the package",
  answers: "Answers to type into the lender's portal",
  emailAnswers: 'Answers in the cover note; a number kept in the vault reads "see the secure copy"',
  documents: "Documents to upload, each its own download (every download is recorded)",
  emailDocuments: "Documents to attach from your own mailbox, each its own download (every download is recorded)",
  notOnFile: "Not on file yet",
  noDocuments: "No stored documents on this deal yet.",
  coverNote: "Cover note",
  coverHint: "Copy it into an email from your own mailbox and attach the files yourself. Nothing is sent or attached from here.",
  copyNote: "Copy the cover note",
  used: "Used in this submission",
  markSubmitted: "Mark submitted",
  markHint: "Records the documents and answers ticked as used, and adds the follow-up task.",
  marked: "Marked submitted. Its follow-up task is on the deal.",
  withdraw: "Withdraw",
  withdrawHint: "Tell the lender yourself. A withdrawn submission stays on record and cannot be reopened.",
  withdrawButton: "Withdraw for good",
  withdrawn: "Withdrawn.",
  secureCopy: "see the secure copy",
  // F2-2b (I11): each signed application copy on the deal, by who signed it
  signedBy: "Application signed by",
  signedApplication: "Signed application",
  everyOwner: "Some lenders ask for every owner's signature.",
} as const;

// The reason text of a vault open from a package: the access log names the lender (Task 8, reason "submission").
export const submissionReason = (lender: string) => `Submission to ${lender}`;

// ---------------------------------------------------------------- the matching panel

export type MatchRow = LenderMatch & {
  hasActiveAgreement: boolean;
  joinHref: string | null; // a prospect's program card on the hub
  channel: PackageChannel; // the package's default: the lender's own channel when it is one of these
  openStatus: string | null; // the words of its open submission on this deal
  declined: boolean; // it declined this deal
  bansDoubleFunding: boolean; // F2-2b: packaged beside other lenders in one press, it is a stacking situation
};

// Each match with what the panel needs besides: the lender's channel and join link, and its submissions on this deal (newest first).
export function matchRows(
  matches: LenderMatch[],
  lenders: ReadonlyMap<number, { channel: string | null; hasActiveAgreement: boolean; joinHref: string | null; bansDoubleFunding: boolean | null }>,
  submissions: { lender_id: number; status: string }[],
): MatchRow[] {
  return matches.map((m) => {
    const l = lenders.get(m.lenderId);
    const mine = submissions.filter((s) => s.lender_id === m.lenderId);
    const open = mine.find((s) => !CLOSED_STATUSES.includes(s.status));
    return {
      ...m,
      hasActiveAgreement: l?.hasActiveAgreement ?? false,
      joinHref: l?.joinHref ?? null,
      channel: l?.channel === "email" ? "email" : "portal",
      openStatus: open ? statusWords(open.status) : null,
      declined: mine.some((s) => s.status === "declined"),
      bansDoubleFunding: l?.bansDoubleFunding === true,
    };
  });
}

// A lender a package can go to from this deal: one you work with, that the deal may fit, with no open submission here and no decline.
export const sendable = (row: MatchRow) => row.canSubmit && row.result.kind !== "excluded" && row.openStatus === null && !row.declined;

// F2-2b: one press's lenders in the order they are packaged, and its stacking sentences (one tick covers them). A lender that bans double
// funding needs the tick in a press of several, even with no stacking on the deal yet, and those lenders go last. Whether a package records
// the acknowledgement is the database's rule (submission_package records it only when it sees stacking for that lender: positions on the
// deal, or another open submission), so when every ticked lender bans double funding, the first one's package records none.
export function pressRows(rows: MatchRow[]) {
  const ordered = [...rows].sort((a, b) => Number(a.bansDoubleFunding) - Number(b.bansDoubleFunding));
  const stacking = ordered.flatMap((r) => r.stacking ?? (r.bansDoubleFunding && rows.length > 1 ? SEND_WORDS.others(r.name) : []));
  return { rows: ordered, stacking };
}

// After a decline, the lenders that still fit, by name (BO §10.3); null while no lender has declined the deal.
export const nextLenders = (matches: LenderMatch[], declined: number[]): string[] | null =>
  declined.length > 0 ? nextAfterDecline(matches, declined).map((m) => m.name) : null;

type LenderRules = { id: number; name: string; criteria: Pick<Criteria, "product" | "required_documents" | "max_dti_bp" | "min_annual_income_cents">[] };

// The document classes a lender states for a product (lender_criteria.required_documents); none stated is [].
export const requiredDocuments = (lenders: LenderRules[], lenderId: number, product: string): string[] =>
  lenders.find((l) => l.id === lenderId)?.criteria.find((c) => c.product === product)?.required_documents ?? [];

// The lender the readiness card judges debt-to-income, minimum income and documents against (Task 15 carry): the lender of the deal's
// newest open submission (`submissions` newest first), with its stated rules for that submission's product. Its documents are not judged
// (ready null) when it lists none; otherwise they are ready when every listed class has a stored file on the deal, and the missing ones are
// named by label. null when no submission is open. Fix round 1 (EN890, I2): a contract counts only as a signed application copy
// (`signed`), as in the package.
export function chosenLender(
  submissions: { lender_id: number; product: string; status: string }[],
  lenders: LenderRules[],
  stored: { id: number; class: string; file_name: string; status: string }[],
  signed: readonly SignedCopy[],
) {
  const open = submissions.find((s) => !CLOSED_STATUSES.includes(s.status));
  const lender = open && lenders.find((l) => l.id === open.lender_id);
  if (!open || !lender) return null;
  const rule = lender.criteria.find((c) => c.product === open.product);
  const required = requiredDocuments(lenders, open.lender_id, open.product);
  const { missing } = packageDocuments(stored, required, signed);
  return {
    lender: { id: lender.id, name: lender.name, max_dti_bp: rule?.max_dti_bp ?? null, min_annual_income_cents: rule?.min_annual_income_cents ?? null },
    documents: { ready: required.length === 0 ? null : missing.length === 0, missing },
  };
}

// ---------------------------------------------------------------- the package

export type PackageAnswer =
  | { kind: "text"; key: string; label: string; text: string }
  | { kind: "vault"; key: string; label: string; valueId: number; last4: string };
export type PackageDocument = { id: number; label: string; file_name: string };

// The answers a lender's form asks for, from the client's records and the deal's fields, each with the key "Mark submitted" records:
// the business and the contact, every deal field with a value (by its label), then the contact's numbers in the vault (masked).
export function packageAnswers(p: {
  business: string | null;
  contact: { first_name: string | null; last_name: string | null; email: string | null; phone: string | null } | null;
  fields: { key: string; label: string; type: string }[];
  custom: Record<string, unknown>;
  values: { id: number; kind: string; last4: string; disposed_at: string | null }[];
}): PackageAnswer[] {
  const text = (key: string, label: string, value: string | null | undefined): PackageAnswer[] => (value ? [{ kind: "text", key, label, text: value }] : []);
  const c = p.contact;
  return [
    ...text("business_name", "Business name", p.business),
    ...(c ? [...text("contact_name", "Contact name", contactName(c)), ...text("contact_email", "Contact email", c.email), ...text("contact_phone", "Contact phone", formatPhone(c.phone))] : []),
    ...p.fields.flatMap((f) => text(f.key, f.label, formatCustomValue(f.type, p.custom[f.key]))),
    ...p.values
      .filter((v) => v.disposed_at === null && Object.hasOwn(VALUE_LABELS, v.kind))
      .map((v): PackageAnswer => ({ kind: "vault", key: `vault:${v.kind}`, label: VALUE_LABELS[v.kind as ValueKind], valueId: v.id, last4: v.last4 })),
  ];
}

// F2-2b (I11): a signed application copy on the deal, by its signer's name
export type SignedCopy = { documentId: number; name: string | null };

// The deal's signed application requests (the page reads only purpose funding_application, never the Fee Agreement), each its copy.
// fix round 1 (EN890, M5): a copy names every signer it has, "and" between them.
export const signedCopies = (requests: { status: string; signed_document_id: number | null; signing_signers: { name: string | null }[] }[]): SignedCopy[] =>
  requests.flatMap((r) => {
    if (r.status !== "signed" || r.signed_document_id === null) return [];
    const names = r.signing_signers.flatMap((s) => (s.name ? [s.name] : []));
    return [{ documentId: r.signed_document_id, name: names.length > 0 ? AND.format(names) : null }];
  });

// The deal's stored files a lender reads, by label, and the lender's required classes (lender_criteria.required_documents for the product)
// with no stored file, by label. F2-2b (I11): every package lists each signed application copy, by who signed it; a contract reaches a
// package only as one of those, so the Fee Agreement and the copy as sent never do, even for a lender that asks for contracts.
export function packageDocuments(stored: { id: number; class: string; file_name: string; status: string }[], required: readonly string[], signed: readonly SignedCopy[] = []) {
  const label = (cls: string) => (Object.hasOwn(CLASS_LABELS, cls) ? CLASS_LABELS[cls as VaultClass] : null);
  const copy = (id: number) => signed.find((s) => s.documentId === id);
  const onFile = stored.filter(
    (d) => d.status === "stored" && (d.class === "contract" ? copy(d.id) !== undefined : (LENDER_CLASSES as readonly string[]).includes(d.class) || required.includes(d.class)),
  );
  return {
    documents: onFile.flatMap((d): PackageDocument[] => {
      const s = copy(d.id);
      const name = s ? (s.name ? `${PACKAGE_WORDS.signedBy} ${s.name}` : PACKAGE_WORDS.signedApplication) : label(d.class);
      return name ? [{ id: d.id, label: name, file_name: d.file_name }] : [];
    }),
    missing: [...new Set(required)].filter((cls) => !onFile.some((d) => d.class === cls)).flatMap((cls) => label(cls) ?? []),
  };
}

/**
 * F2-C2 (F-2 spec §6.3): the share of an owner who signs their own copy: a whole number from 20 to 100 (pack v18's ownership_percent), else
 * null. Its SQL twin is private.owner_signs (tests/fixtures/funding/owner-sign-shares.json pins both).
 */
export const ownerShare = (custom: unknown): number | null => {
  const share = isRecord(custom) ? custom.ownership_percent : null;
  return Number.isInteger(share) && (share as number) >= 20 && (share as number) <= 100 ? (share as number) : null;
};

// F2-2b (F-2 spec §9.3, §6.3): the owners with 20% or more (pack v18's ownership_percent) who have no signed application copy on the
// deal, in words, or null. Information only: package_check does not require it.
export function unsignedOwners(
  owners: { id: number; first_name: string | null; last_name: string | null; email: string | null; phone: string | null; custom: unknown }[],
  requests: { status: string; signing_signers: { contact_id: number | null }[] }[],
): string | null {
  const signed = (id: number) => requests.some((r) => r.status === "signed" && r.signing_signers.some((s) => s.contact_id === id));
  const left = owners.filter((o) => ownerShare(o.custom) !== null && !signed(o.id)).map((o) => `${contactName(o)} (${ownerShare(o.custom)}%)`);
  return left.length === 0 ? null : `${AND.format(left)} ${left.length === 1 ? "has" : "have"} not signed. ${PACKAGE_WORDS.everyOwner}`;
}

// The cover note of an email package, fixed text: the documents by label and the answers by question label; a vault number never, only
// "see the secure copy". The person copies it into their own mailbox and attaches the files there (spec §5.5: the CRM attaches nothing).
export function coverNote(p: { lender: string; business: string; product: string; answers: PackageAnswer[]; documents: PackageDocument[] }): string {
  return [
    `Subject: Submission for ${p.business}: ${p.product}`,
    "",
    `Hello ${p.lender} team,`,
    "",
    `Please find our submission for ${p.business}: ${p.product}.`,
    ...(p.documents.length > 0 ? ["", "Documents:", ...p.documents.map((d) => `- ${d.label} (${d.file_name})`)] : []),
    ...(p.answers.length > 0 ? ["", "Answers:", ...p.answers.map((a) => `- ${a.label}: ${a.kind === "vault" ? PACKAGE_WORDS.secureCopy : a.text}`)] : []),
    "",
    "Thank you.",
  ].join("\n");
}
