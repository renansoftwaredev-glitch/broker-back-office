import { formatPhone } from "@/lib/contacts/phone";
import { formatMoney } from "@/lib/format";
import { isRecord } from "@/lib/record";
import type { WrittenDocument } from "@/lib/signing/document";
import { composePdf } from "@/lib/signing/pdf";

// "Business funding application" (Task F1-2d, funding spec §12, §20): the Letter PDF the applicant signs, composed by the server from the
// deal's current answers. Pure, so the portal's sign route, the staff send and the deal page's read share it: the same answers always make
// the same bytes (composePdf writes no clock or random value), which is how an unsigned request is reused and how "changed since signed"
// is read. Identity numbers are only ever their last 4 ("on file, ending 1234", F12); the file names the broker business only (I6).

export const APPLICATION_TITLE = "Business funding application";
export const NOT_AN_APPROVAL = "This is an application, not an approval. Each lender decides on its own and states its own terms.";
// §12's certification, as the spec quotes it and no more (EN674 M5: it adds no duty; Renan may change the words)
export const CERTIFICATION = "The facts above are true and complete to the best of my knowledge.";
const SIGNED_NOTE = "Signed electronically: the signed copy carries the signature and its record on its last pages.";
const NOT_GIVEN = "Not given";

export type ApplicationOwner = { name: string; email: string | null; phone: string | null; percent: number | null; applicant: boolean; ssn: string | null; itin: string | null };
export type ApplicationAnswers = {
  business: { legalName: string | null; dba: string | null; entityType: string | null; industry: string | null; state: string | null; startedOn: string | null; ein: string | null };
  owners: ApplicationOwner[]; // the applicant first
  need: { amountCents: number | null; product: string | null; useOfFunds: string | null; neededBy: string | null };
  stated: { monthlySalesCents: number | null; existingAdvances: number | null; creditRange: string | null };
};

// ---------------------------------------------------------------- the rows they are read from

type Custom = Record<string, unknown> | null;
export type ApplicationContact = { id: number; first_name: string | null; last_name: string | null; email: string | null; phone: string | null; custom: Custom };
export type ApplicationRows = {
  deal: { custom: Custom };
  applicant: ApplicationContact;
  company: { name: string; custom: Custom } | null;
  others: ApplicationContact[]; // the company's other contacts, oldest first; only those with a share are owners
  values: { contact_id: number; kind: string; last4: string }[]; // vault_values on file (never a number, only its last 4)
};

const text = (v: unknown) => (typeof v === "string" && v.trim() !== "" ? v.trim() : null);
const whole = (v: unknown) => (Number.isSafeInteger(v) ? (v as number) : null);
const fullName = (k: ApplicationContact) => [k.first_name, k.last_name].map(text).filter(Boolean).join(" ");
const share = (k: ApplicationContact) => whole(isRecord(k.custom) ? k.custom.ownership_percent : null);

/** The answers as the deal, its applicant, the company's other owners and the numbers on file hold them now. */
export function applicationAnswers({ deal, applicant, company, others, values }: ApplicationRows): ApplicationAnswers {
  const c = isRecord(deal.custom) ? deal.custom : {};
  const last4 = (contactId: number, kind: string) => values.find((v) => v.contact_id === contactId && v.kind === kind)?.last4 ?? null;
  const owner = (k: ApplicationContact, isApplicant: boolean): ApplicationOwner => ({
    name: fullName(k),
    email: text(k.email),
    phone: text(k.phone),
    percent: share(k),
    applicant: isApplicant,
    ssn: last4(k.id, "ssn"),
    itin: last4(k.id, "itin"),
  });
  return {
    business: {
      legalName: text(company?.name),
      dba: text(isRecord(company?.custom) ? company.custom.dba : null),
      entityType: text(c.entity_type),
      industry: text(c.industry),
      state: text(c.state),
      startedOn: text(c.business_started_on),
      ein: last4(applicant.id, "ein"),
    },
    owners: [owner(applicant, true), ...others.filter((k) => share(k) !== null).map((k) => owner(k, false))],
    need: { amountCents: whole(c.amount_requested), product: text(c.product), useOfFunds: text(c.use_of_funds), neededBy: text(c.needed_by) },
    stated: { monthlySalesCents: whole(c.monthly_revenue_stated), existingAdvances: whole(c.existing_advances), creditRange: text(c.credit_range_stated) },
  };
}

// ---------------------------------------------------------------- the words

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
// a calendar day ("2026-12-01") in words, read from its digits (no time zone, no clock)
const day = (iso: string | null, withDay: boolean) => {
  const m = iso ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso) : null;
  const month = m ? MONTHS[Number(m[2]) - 1] : undefined;
  if (!m || !month) return iso ?? NOT_GIVEN;
  return withDay ? `${month} ${Number(m[3])}, ${m[1]}` : `${month} ${m[1]}`;
};
const money = (cents: number | null) => (cents === null ? NOT_GIVEN : formatMoney(cents));
// only a last 4 is ever printed: anything else reads as not on file (F12)
const onFile = (label: string, last4: string | null) => `${label}: ${last4 !== null && /^\d{4}$/.test(last4) ? `on file, ending ${last4}` : "not on file"}`;
const advances = (n: number | null) => (n === null ? NOT_GIVEN : n === 0 ? "None" : n === 1 ? "1" : "2 or more");

type Section = { heading: string; lines: string[] };

function sections(a: ApplicationAnswers): Section[] {
  const b = a.business;
  return [
    {
      heading: "The business",
      lines: [
        `Legal name: ${b.legalName ?? NOT_GIVEN}`,
        ...(b.dba ? [`Doing business as: ${b.dba}`] : []),
        `Kind of business: ${b.entityType ?? NOT_GIVEN}`,
        `Industry: ${b.industry ?? NOT_GIVEN}`,
        `State: ${b.state ?? NOT_GIVEN}`,
        `In business since: ${b.startedOn ? day(b.startedOn, false) : NOT_GIVEN}`,
        onFile("EIN", b.ein),
      ],
    },
    {
      heading: "Owners and shares",
      lines: a.owners.flatMap((o) => [
        `${o.name || NOT_GIVEN}${o.applicant ? " (applicant)" : ""}: ${o.percent === null ? "share not given" : `${o.percent}%`}`,
        ...([o.email, o.phone ? formatPhone(o.phone) : null].some(Boolean) ? [[o.email, o.phone ? formatPhone(o.phone) : null].filter(Boolean).join(", ")] : []),
        ...(o.applicant || o.ssn || o.itin ? [o.itin && !o.ssn ? onFile("ITIN", o.itin) : onFile("SSN", o.ssn)] : []),
      ]),
    },
    {
      heading: "What you need",
      lines: [
        `Amount: ${money(a.need.amountCents)}`,
        `Kind of funding: ${a.need.product ?? "Not sure"}`,
        `Use of the money: ${a.need.useOfFunds ?? NOT_GIVEN}`,
        `Needed by: ${a.need.neededBy ? day(a.need.neededBy, true) : NOT_GIVEN}`,
      ],
    },
    {
      heading: "What you told us",
      lines: [
        `Monthly sales, as you told us: ${money(a.stated.monthlySalesCents)}`,
        `Advances you have now, as you told us: ${advances(a.stated.existingAdvances)}`,
        `Credit score range, as you told us: ${a.stated.creditRange ?? NOT_GIVEN}`,
      ],
    },
  ];
}

const applicant = (a: ApplicationAnswers) => a.owners.find((o) => o.applicant)?.name || "the applicant";

/** The application's words, line by line, as the PDF prints them. */
export function applicationText(a: ApplicationAnswers, business: string): string[] {
  return [
    APPLICATION_TITLE,
    `${business} prepared this application from your answers.`,
    ...sections(a).flatMap((s) => [s.heading, ...s.lines]),
    "Certification",
    CERTIFICATION,
    NOT_AN_APPROVAL,
    `Signature of ${applicant(a)}`,
    SIGNED_NOTE,
  ];
}

/** The application as a Letter PDF: one signature box for the applicant; the business as producer and creator. */
export async function applicationPdf(a: ApplicationAnswers, business: string): Promise<{ bytes: Uint8Array; pages: number }> {
  const para = (line: string) => ({ type: "paragraph" as const, lines: [[{ text: line }]] });
  const written: WrittenDocument = {
    blocks: [
      { type: "heading", lines: [[{ text: APPLICATION_TITLE }]] },
      para(`${business} prepared this application from your answers.`),
      ...sections(a).flatMap((s) => [{ type: "subheading" as const, lines: [[{ text: s.heading }]] }, { type: "paragraph" as const, lines: s.lines.map((l) => [{ text: l }]) }]),
      { type: "subheading", lines: [[{ text: "Certification" }]] },
      para(CERTIFICATION),
      para(NOT_AN_APPROVAL),
      { type: "field", kind: "signature", signer: 1, label: `Signature of ${applicant(a)}`, required: true },
      para(SIGNED_NOTE),
    ],
  };
  const { bytes, pages } = await composePdf(written, { title: APPLICATION_TITLE, business, roles: ["Applicant"] });
  return { bytes, pages };
}

// ---------------------------------------------------------------- the deal page's read (bar f)

export type ApplicationState = "none" | "sent" | "signed" | "changed";
export type ApplicationRequestRow = { id: number; status: string; original_sha256: string; signed_at: string | null; sent_by: string | null };
const OPEN = ["sent", "viewed", "partly_signed"];

/**
 * The application's state for a deal from its funding_application requests and the hex SHA-256 of what its answers make now: a request
 * staff sent, newer than the newest signed one and still waiting for its signature, is "sent" (EN674 M3: one the portal made and never
 * signed was emailed to nobody, so it is not); else the newest signed one is "signed", or "changed" once the answers no longer make its
 * document; else "none" (stopped and expired requests count for nothing).
 */
export function applicationState(rows: ApplicationRequestRow[], currentSha256: string): { state: ApplicationState; requestId: number | null } {
  const signed = rows.filter((r) => r.status === "signed").sort((x, y) => y.id - x.id)[0];
  const open = rows.filter((r) => OPEN.includes(r.status) && r.sent_by !== null && (!signed || r.id > signed.id)).sort((x, y) => y.id - x.id)[0];
  if (open) return { state: "sent", requestId: open.id };
  if (!signed) return { state: "none", requestId: null };
  return { state: signed.original_sha256.replace(/^\\x/, "") === currentSha256 ? "signed" : "changed", requestId: signed.id };
}
