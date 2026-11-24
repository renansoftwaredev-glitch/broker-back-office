import "server-only";
import { createHash } from "node:crypto";
import type { ScopedDb } from "@/lib/sync/scoped-db";
import { answersJson, type ApplicationContact, applicationAnswers, applicationPdf, type ApplicationRows, applicationText } from "./application-pdf";

// The application's answers as the deal holds them now, read through the client's scopedDb (Task F1-2d): the portal's sign route, the
// staff send and the deal page's read all read them the same way, so the same answers make the same document whoever asks (the last 4 of
// an identity number is read here whatever the member's own vault grant: the PDF is the applicant's, F12). Nothing here logs an answer.

const failure = (what: string, code: string | undefined) => Object.assign(new Error(`Could not ${what}`), { code });
const CONTACT = "id, first_name, last_name, email, phone, custom, company_id";
type ContactRow = ApplicationContact & { company_id: number | null };

/**
 * The deal's application as a PDF, with the hex SHA-256 of its bytes, its page count and its words line by line (C441: the text kept at
 * sign). F2-C2: `signer`, an owner's contact id, composes that owner's own copy (their signature, only their own last 4); EN908 (I1) one
 * who is not an owner on the application has none (NOT_FOUND). C575: `answersSha256`, the hex SHA-256 of the stable JSON of the answers
 * this copy reads (answersJson; EN908 M1), kept at signing. EN908 (I1), EN912: the business and its owners are the deal's company,
 * coalesce(opportunities.company_id, its contact's), as private.deal_owner and the deal page's owners read them.
 */
export async function composeApplication(
  db: ScopedDb,
  opportunityId: number,
  business: string,
  signer?: number,
): Promise<{ bytes: Uint8Array; sha256: string; answersSha256: string; pages: number; text: string[] }> {
  const deal = await db.select("opportunities", "contact_id, company_id, custom").eq("id", opportunityId).maybeSingle();
  if (deal.error || !deal.data) throw failure("read the application's deal", deal.error?.code ?? "NOT_FOUND");
  const { contact_id: contactId, company_id: dealCompany, custom } = deal.data as { contact_id: number | null; company_id: number | null; custom: Record<string, unknown> | null };
  const applicant = await db.select("contacts", CONTACT).eq("id", contactId as number).maybeSingle();
  if (applicant.error || !applicant.data) throw failure("read the applicant", applicant.error?.code ?? "NOT_FOUND");
  const person = applicant.data as ContactRow;
  const companyId = dealCompany ?? person.company_id; // EN912: a deal whose company is not set yet reads its contact's
  let company: { name: string; domain: string | null; custom: Record<string, unknown> | null } | null = null; // F2-C1: the website is the domain
  let others: ContactRow[] = [];
  if (companyId !== null) {
    const [firm, people] = await Promise.all([
      db.select("companies", "name, domain, custom").eq("id", companyId).maybeSingle(),
      db.select("contacts", CONTACT).eq("company_id", companyId).neq("id", person.id).order("id"),
    ]);
    if (firm.error || people.error) throw failure("read the application's business", (firm.error ?? people.error)?.code);
    company = firm.data as typeof company;
    others = (people.data ?? []) as ContactRow[];
  }
  const [values, advances] = await Promise.all([
    db
      .select("vault_values", "contact_id, kind, last4")
      .in("contact_id", [person.id, ...others.map((k) => k.id)])
      .in("kind", ["ssn", "itin", "ein"])
      .is("disposed_at", null),
    db.select("funding_advances", "lender_name, balance_cents, payment_cents, payment_every, source").eq("opportunity_id", opportunityId).order("id"), // F2-D
  ]);
  if (values.error) throw failure("read the numbers on file", values.error.code);
  if (advances.error) throw failure("read the advances", advances.error.code);
  const answers = applicationAnswers({
    deal: { custom },
    applicant: person,
    company,
    others,
    values: (values.data ?? []) as { contact_id: number; kind: string; last4: string }[],
    advances: (advances.data ?? []) as ApplicationRows["advances"],
  });
  const { bytes, pages } = await applicationPdf(answers, business, signer);
  return {
    bytes,
    sha256: createHash("sha256").update(bytes).digest("hex"),
    answersSha256: createHash("sha256").update(answersJson(answers, signer)).digest("hex"),
    pages,
    text: applicationText(answers, business, signer),
  };
}

/**
 * C472 (Task F1-2h; task-f1-10-review.md M1): one hex SHA-256 of the lines the portal's step 5 shows, the application's (composeApplication's
 * `text`) and the disclosure's (portalDisclosure's `lines`), as JSON so no line can move between the lists or split unseen. The page posts
 * it with the signature; the sign route builds both again and refuses when its own hash differs.
 */
export function shownHash(document: string[], disclosure: string[]): string {
  return createHash("sha256").update(JSON.stringify([document, disclosure])).digest("hex");
}
