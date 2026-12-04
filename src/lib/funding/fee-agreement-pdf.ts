import type { WrittenDocument } from "@/lib/signing/document";
import { composePdf } from "@/lib/signing/pdf";

// The Fee Agreement as the client signs it (F2-B, funding F-2 spec §5.2 (c)): a written Letter PDF the server composes at Sign, each of the
// 7 points headed by the initials the client typed for it (never the ones signing derives from the name), then the typed full name, the
// day and the signature box; signing's own stamp adds the signature and its record. The same answers make the same bytes (composePdf writes
// no clock or random value), so a second press the same day reuses the unsigned request (link_fee_agreement_sign, hash first).

export const AGREEMENT_PDF_TITLE = "Fee agreement";
const SIGNED_NOTE = "Signed electronically: the signed copy carries the signature and its record on its last pages.";

/** The published agreement's clauses (broker P0 Task 13) with the client's initials, name and day (dateSignedText in their time zone), as a Letter PDF. */
export async function feeAgreementPdf(a: { clauses: readonly string[]; business: string; name: string; initials: readonly string[]; date: string }): Promise<{ bytes: Uint8Array; pages: number }> {
  const written: WrittenDocument = {
    blocks: [
      { type: "heading", lines: [[{ text: AGREEMENT_PDF_TITLE }]] },
      ...a.clauses.map((clause, i) => ({
        type: "paragraph" as const,
        lines: [[{ text: `${i + 1}. Initials: ${a.initials[i]!.trim()}`, bold: true }], [{ text: clause }]],
      })),
      { type: "paragraph", lines: [[{ text: `Full name: ${a.name}` }], [{ text: `Date: ${a.date}` }]] },
      { type: "field", kind: "signature", signer: 1, label: `Signature of ${a.name}`.slice(0, 80), required: true },
      { type: "paragraph", lines: [[{ text: SIGNED_NOTE }]] },
    ],
  };
  const { bytes, pages } = await composePdf(written, { title: AGREEMENT_PDF_TITLE, business: a.business, roles: ["Client"] });
  return { bytes, pages };
}
