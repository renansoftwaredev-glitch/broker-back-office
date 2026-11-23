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

// Task F2-C1 (funding F-2 spec §6.2): an address as the records hold it, and a loan or advance the applicant listed (F2-D: the deal's
// funding_advances rows the client stated)
export type Address = { street: string | null; city: string | null; state: string | null; zip: string | null };
export type ApplicationAdvance = { lender: string; balanceCents: number | null; paymentCents: number | null; every: string | null };
export type ApplicationOwner = {
  contactId?: number; // F2-C2: the contact, so an owner's own copy is theirs (applicationText's signer)
  first?: string | null; // EN908 (I3): "as Dana told us" on an owner's copy
  name: string;
  email: string | null;
  phone: string | null;
  percent: number | null;
  applicant: boolean;
  ssn: string | null;
  itin: string | null;
  home: Address;
  homePhone: string | null;
};
export type ApplicationAnswers = {
  business: {
    legalName: string | null;
    dba: string | null;
    entityType: string | null;
    industry: string | null;
    state: string | null;
    startedOn: string | null;
    ein: string | null;
    address: Address;
    phone: string | null;
    website: string | null;
    formedIn: string | null;
  };
  owners: ApplicationOwner[]; // the applicant first
  need: { amountCents: number | null; product: string | null; useOfFunds: string | null; neededBy: string | null };
  stated: {
    monthlySalesCents: number | null;
    existingAdvances: number | null;
    creditRange: string | null;
    annualSalesCents: number | null;
    cardSalesCents: number | null;
    seasonal: boolean | null;
    advances: ApplicationAdvance[];
  };
  // the place of business: Rent, Mortgage or Neither; the rest only for rent or a mortgage
  place: { type: string | null; current: boolean | null; paymentCents: number | null; landlord: string | null; landlordContact: string | null; landlordPhone: string | null };
};

// ---------------------------------------------------------------- the rows they are read from

type Custom = Record<string, unknown> | null;
export type ApplicationContact = { id: number; first_name: string | null; last_name: string | null; email: string | null; phone: string | null; custom: Custom };
export type ApplicationRows = {
  deal: { custom: Custom };
  applicant: ApplicationContact;
  company: { name: string; domain?: string | null; custom: Custom } | null;
  others: ApplicationContact[]; // the company's other contacts, oldest first; only those with a share are owners
  values: { contact_id: number; kind: string; last4: string }[]; // vault_values on file (never a number, only its last 4)
  // F2-D (§7.2): the deal's current advances, oldest first; only the client's own (source client) are answers on the application
  advances: { lender_name: string; balance_cents: number | null; payment_cents: number | null; payment_every: string | null; source: string }[];
};

const text = (v: unknown) => (typeof v === "string" && v.trim() !== "" ? v.trim() : null);
const whole = (v: unknown) => (Number.isSafeInteger(v) ? (v as number) : null);
const fullName = (k: ApplicationContact) => [k.first_name, k.last_name].map(text).filter(Boolean).join(" ");
const share = (k: ApplicationContact) => whole(isRecord(k.custom) ? k.custom.ownership_percent : null);
const yes = (v: unknown) => (typeof v === "boolean" ? v : null);
const addressOf = (c: Custom, prefix: "business" | "home"): Address => {
  const r = isRecord(c) ? c : {};
  return { street: text(r[`${prefix}_street`]), city: text(r[`${prefix}_city`]), state: text(r[`${prefix}_state`]), zip: text(r[`${prefix}_zip`]) };
};
// F2-D: the advances the client stated (step 2's rows, or staff's "the client told us"); the statements', a lender's and our funding's are
// the file's, never the applicant's answers. A paid-off row stays: it was owed when stated, so Mark funded never changes a signed copy.
const advancesOf = (rows: ApplicationRows["advances"]): ApplicationAdvance[] =>
  rows
    .filter((r) => r.source === "client")
    .map((r) => ({ lender: r.lender_name, balanceCents: whole(r.balance_cents), paymentCents: whole(r.payment_cents), every: text(r.payment_every) }));

/** The answers as the deal, its applicant, the company's other owners and the numbers on file hold them now. */
export function applicationAnswers({ deal, applicant, company, others, values, advances }: ApplicationRows): ApplicationAnswers {
  const c = isRecord(deal.custom) ? deal.custom : {};
  const last4 = (contactId: number, kind: string) => values.find((v) => v.contact_id === contactId && v.kind === kind)?.last4 ?? null;
  const owner = (k: ApplicationContact, isApplicant: boolean): ApplicationOwner => ({
    contactId: k.id,
    first: text(k.first_name),
    name: fullName(k),
    email: text(k.email),
    phone: text(k.phone),
    percent: share(k),
    applicant: isApplicant,
    ssn: last4(k.id, "ssn"),
    itin: last4(k.id, "itin"),
    home: addressOf(k.custom, "home"),
    homePhone: text(isRecord(k.custom) ? k.custom.home_phone : null),
  });
  const firm = isRecord(company?.custom) ? company.custom : {};
  return {
    business: {
      legalName: text(company?.name),
      dba: text(isRecord(company?.custom) ? company.custom.dba : null),
      entityType: text(c.entity_type),
      industry: text(c.industry),
      state: text(c.state),
      startedOn: text(c.business_started_on),
      ein: last4(applicant.id, "ein"),
      address: addressOf(firm, "business"),
      phone: text(firm.location_phone),
      website: text(company?.domain),
      formedIn: text(firm.incorporation_state),
    },
    owners: [owner(applicant, true), ...others.filter((k) => share(k) !== null).map((k) => owner(k, false))],
    need: { amountCents: whole(c.amount_requested), product: text(c.product), useOfFunds: text(c.use_of_funds), neededBy: text(c.needed_by) },
    stated: {
      monthlySalesCents: whole(c.monthly_revenue_stated),
      existingAdvances: whole(c.existing_advances),
      creditRange: text(c.credit_range_stated),
      annualSalesCents: whole(c.annual_revenue_stated),
      cardSalesCents: whole(c.monthly_card_sales_stated),
      seasonal: yes(c.seasonal_business),
      advances: advancesOf(advances),
    },
    place: {
      type: text(c.property_type),
      current: yes(c.property_current),
      paymentCents: whole(c.property_payment),
      landlord: text(c.landlord_name),
      landlordContact: text(c.landlord_contact),
      landlordPhone: text(c.landlord_phone),
    },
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
// only a last 4 is ever printed: anything else reads as not on file (F12). F2-C2: a copy shows only its own signer's last 4; anyone else's
// number (and on an owner's copy the business's EIN) reads only "on file"
const onFile = (label: string, last4: string | null, own = true) =>
  `${label}: ${last4 !== null && /^\d{4}$/.test(last4) ? (own ? `on file, ending ${last4}` : "on file") : "not on file"}`;
const advances = (n: number | null) => (n === null ? NOT_GIVEN : n === 0 ? "None" : n === 1 ? "1" : "2 or more");
// F2-C1: the words for the new answers
const yesNo = (v: boolean | null) => (v === null ? NOT_GIVEN : v ? "Yes" : "No");
const phoneText = (v: string | null) => (v ? formatPhone(v) : NOT_GIVEN);
const addressText = (a: Address) => [a.street, a.city, [a.state, a.zip].filter(Boolean).join(" ")].filter(Boolean).join(", ") || NOT_GIVEN;
const given = (a: Address) => Object.values(a).some((v) => v !== null);
const PLACES: Record<string, string> = { Rent: "Rented", Mortgage: "Has a mortgage", Neither: "Neither" };
// EN897 M4: how often a payment is made, as a sentence says it ("$389.00 a business day")
const EVERY: Record<string, string> = { daily: "a business day", weekly: "a week", every_2_weeks: "every 2 weeks", monthly: "a month" };
const advanceLine = (r: ApplicationAdvance) => {
  const payment = r.paymentCents !== null ? [formatMoney(r.paymentCents), r.every ? EVERY[r.every] : null].filter(Boolean).join(" ") : null;
  return `Loan or advance: ${[r.lender, `${money(r.balanceCents)} still owed`, payment].filter(Boolean).join(", ")}`;
};
const landlordLine = (p: ApplicationAnswers["place"]) => {
  const reach = [p.landlordContact, p.landlordPhone ? formatPhone(p.landlordPhone) : null].filter(Boolean).join(", ");
  return `Landlord or mortgage company: ${p.landlord ? `${p.landlord}${reach ? ` (${reach})` : ""}` : NOT_GIVEN}`;
};

type Section = { heading: string; lines: string[] };

function sections(a: ApplicationAnswers, signer: ApplicationOwner): Section[] {
  const b = a.business;
  // EN908 (I3, the controller's ruling): on an owner's copy the applicant's answers are the applicant's, never the owner's own; the
  // applicant's personal credit range is left off; anyone else's home address and phone read "on file", as their last 4
  const own = signer.applicant;
  const told = own ? "as you told us" : `as ${teller(a)} told us`;
  return [
    {
      heading: "The business",
      lines: [
        `Legal name: ${b.legalName ?? NOT_GIVEN}`,
        ...(b.dba ? [`Doing business as: ${b.dba}`] : []),
        `Kind of business: ${b.entityType ?? NOT_GIVEN}`,
        `Industry: ${b.industry ?? NOT_GIVEN}`,
        // EN897 M4: the address shows the state; without one, the state the business is in stands alone
        ...(b.address.state ? [] : [`State the business is in: ${b.state ?? NOT_GIVEN}`]),
        `Business address: ${addressText(b.address)}`,
        `Business phone: ${phoneText(b.phone)}`,
        `Website: ${b.website ?? NOT_GIVEN}`,
        `State where the business was formed: ${b.formedIn ?? NOT_GIVEN}`,
        `In business since: ${b.startedOn ? day(b.startedOn, false) : NOT_GIVEN}`,
        onFile("EIN", b.ein, signer?.applicant !== false),
      ],
    },
    {
      heading: "Owners and shares",
      lines: a.owners.flatMap((o) => [
        `${o.name || NOT_GIVEN}${o.applicant ? " (applicant)" : ""}: ${o.percent === null ? "share not given" : `${o.percent}%`}`,
        ...([o.email, o.phone ? formatPhone(o.phone) : null].some(Boolean) ? [[o.email, o.phone ? formatPhone(o.phone) : null].filter(Boolean).join(", ")] : []),
        ...(o === signer
          ? [`Home address: ${addressText(o.home)}`, ...(o.homePhone ? [`Home phone: ${formatPhone(o.homePhone)}`] : [])]
          : [...(given(o.home) ? ["Home address: on file"] : []), ...(o.homePhone ? ["Home phone: on file"] : [])]),
        ...(o.applicant || o === signer || o.ssn || o.itin ? [o.itin && !o.ssn ? onFile("ITIN", o.itin, o === signer) : onFile("SSN", o.ssn, o === signer)] : []),
      ]),
    },
    {
      heading: own ? "What you need" : "What the business needs",
      lines: [
        `Amount: ${money(a.need.amountCents)}`,
        `Kind of funding: ${a.need.product ?? "Not sure"}`,
        `Use of the money: ${a.need.useOfFunds ?? NOT_GIVEN}`,
        `Needed by: ${a.need.neededBy ? day(a.need.neededBy, true) : NOT_GIVEN}`,
      ],
    },
    {
      heading: own ? "What you told us" : `What ${teller(a)} told us`,
      lines: [
        `Sales in the last 12 months, ${told}: ${money(a.stated.annualSalesCents)}`,
        `Monthly sales, ${told}: ${money(a.stated.monthlySalesCents)}`,
        `Card sales in a typical month, ${told}: ${money(a.stated.cardSalesCents)}`,
        `Seasonal sales: ${yesNo(a.stated.seasonal)}`,
        // EN918 (M6): with rows listed, their count (the stated count says only "2 or more")
        `Advances ${own ? "you have" : "the business has"} now, ${told}: ${a.stated.advances.length > 0 ? a.stated.advances.length : advances(a.stated.existingAdvances)}`,
        ...a.stated.advances.map(advanceLine),
        ...(own ? [`Credit score range, as you told us: ${a.stated.creditRange ?? NOT_GIVEN}`] : []),
      ],
    },
    {
      heading: "Place of business",
      lines: [
        `Place of business: ${a.place.type ? (PLACES[a.place.type] ?? a.place.type) : NOT_GIVEN}`,
        ...(a.place.type === "Rent" || a.place.type === "Mortgage"
          ? [`Payments up to date: ${yesNo(a.place.current)}`, `Monthly rent or mortgage payment: ${money(a.place.paymentCents)}`, landlordLine(a.place)]
          : []),
      ],
    },
  ];
}

// F2-C2: who signs this copy: the applicant, or the owner with this contact id. EN908 (I1): a contact who is not an owner on the
// application has no copy at all (NOT_FOUND), never the applicant's in its place
const applicantOf = (a: ApplicationAnswers) => a.owners.find((o) => o.applicant)!;
function signerOf(a: ApplicationAnswers, contactId?: number): ApplicationOwner {
  const signer = contactId === undefined ? applicantOf(a) : a.owners.find((o) => o.contactId === contactId);
  if (!signer) throw Object.assign(new Error("Not an owner on this application"), { code: "NOT_FOUND" });
  return signer;
}
const signature = (signer: ApplicationOwner) => `Signature of ${signer.name || "the applicant"}`;
// EN908 (I3): whose answers an owner's copy holds: the applicant's full name, and first name in "as Dana told us"
const teller = (a: ApplicationAnswers) => applicantOf(a).first || applicantOf(a).name || "the applicant";
const lead = (a: ApplicationAnswers, signer: ApplicationOwner, business: string) =>
  `${business} prepared this application from ${signer.applicant ? "your" : `${applicantOf(a).name || "the applicant"}'s`} answers.`;

/** The application's words, line by line, as the PDF prints them; F2-C2: `signer`, an owner's contact id, for that owner's own copy. */
export function applicationText(a: ApplicationAnswers, business: string, signer?: number): string[] {
  const who = signerOf(a, signer);
  return [
    APPLICATION_TITLE,
    lead(a, who, business),
    ...sections(a, who).flatMap((s) => [s.heading, ...s.lines]),
    "Certification",
    CERTIFICATION,
    NOT_AN_APPROVAL,
    signature(who),
    SIGNED_NOTE,
  ];
}

/** The application as a Letter PDF: one signature box for its signer (the applicant, or an owner on their own copy); the business as producer and creator. */
export async function applicationPdf(a: ApplicationAnswers, business: string, signer?: number): Promise<{ bytes: Uint8Array; pages: number }> {
  const who = signerOf(a, signer);
  const para = (line: string) => ({ type: "paragraph" as const, lines: [[{ text: line }]] });
  const written: WrittenDocument = {
    blocks: [
      { type: "heading", lines: [[{ text: APPLICATION_TITLE }]] },
      para(lead(a, who, business)),
      ...sections(a, who).flatMap((s) => [{ type: "subheading" as const, lines: [[{ text: s.heading }]] }, { type: "paragraph" as const, lines: s.lines.map((l) => [{ text: l }]) }]),
      { type: "subheading", lines: [[{ text: "Certification" }]] },
      para(CERTIFICATION),
      para(NOT_AN_APPROVAL),
      { type: "field", kind: "signature", signer: 1, label: signature(who), required: true },
      para(SIGNED_NOTE),
    ],
  };
  const { bytes, pages } = await composePdf(written, { title: APPLICATION_TITLE, business, roles: [who.applicant ? "Applicant" : "Owner"] });
  return { bytes, pages };
}

// ---------------------------------------------------------------- the deal page's read (bar f)

export type ApplicationState = "none" | "sent" | "signed" | "changed";
// C575: `answers_sha256`, the answers' digest kept at signing (null for one signed before)
export type ApplicationRequestRow = { id: number; status: string; original_sha256: string; answers_sha256?: string | null; signed_at: string | null; sent_by: string | null };
const OPEN = ["sent", "viewed", "partly_signed"];

/**
 * The application's state for a deal from its funding_application requests and the hex SHA-256 of what its answers make now: a request
 * staff sent, newer than the newest signed one and still waiting for its signature, is "sent" (EN674 M3: one the portal made and never
 * signed was emailed to nobody, so it is not); else the newest signed one is "signed", or "changed" once the answers no longer make its
 * document; else "none" (stopped and expired requests count for nothing). C575: a request that kept its answers' digest is "changed" only
 * once the answers' digest differs (`currentAnswers`), so a wording change never flags it; one signed before compares the PDF's bytes.
 */
export function applicationState(rows: ApplicationRequestRow[], currentSha256: string, currentAnswers = ""): { state: ApplicationState; requestId: number | null } {
  const signed = rows.filter((r) => r.status === "signed").sort((x, y) => y.id - x.id)[0];
  const open = rows.filter((r) => OPEN.includes(r.status) && r.sent_by !== null && (!signed || r.id > signed.id)).sort((x, y) => y.id - x.id)[0];
  if (open) return { state: "sent", requestId: open.id };
  if (!signed) return { state: "none", requestId: null };
  const same = signed.answers_sha256 ? signed.answers_sha256.replace(/^\\x/, "") === currentAnswers : signed.original_sha256.replace(/^\\x/, "") === currentSha256;
  return { state: same ? "signed" : "changed", requestId: signed.id };
}

/**
 * C575: the answers as stable JSON, the digest's input: keys in order at every level, and null, "" and empty lists and objects dropped, so a
 * field added with no value is the same answers and counts as changed only once it holds one. false and 0 are answers. EN908 (M1): the
 * answers one copy reads (`signer`, as applicationText's): never another owner's own fields (their home address, phone and numbers), and on
 * an owner's copy never the applicant's credit range, so one owner's own step never flags another's copy as changed.
 */
export function answersJson(a: ApplicationAnswers, signer?: number): string {
  const who = signerOf(a, signer);
  const read = {
    ...a,
    owners: a.owners.map((o) => (o === who ? o : { ...o, ssn: null, itin: null, home: null, homePhone: null })),
    stated: who.applicant ? a.stated : { ...a.stated, creditRange: null },
  };
  const kept = (v: unknown): unknown => {
    if (Array.isArray(v)) {
      const items = v.map(kept).filter((x) => x !== undefined);
      return items.length > 0 ? items : undefined;
    }
    if (isRecord(v)) {
      const entries = Object.keys(v)
        .sort()
        .flatMap((k) => {
          const x = kept(v[k]);
          return x === undefined ? [] : [[k, x] as const];
        });
      return entries.length > 0 ? Object.fromEntries(entries) : undefined;
    }
    return v === null || v === undefined || v === "" ? undefined : v;
  };
  return JSON.stringify(kept(read) ?? {});
}
