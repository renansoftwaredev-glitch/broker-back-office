import { PDFDocument, rgb, StandardFonts } from "@pdfme/pdf-lib";
import type { Field } from "@/lib/signing/fields";
import { textToPdf } from "@/lib/signing/pdf";

// The partner program's documents (Task 94c; spec §10): the starter partner agreement, its version without pay for a partner who earns no
// commission (EN212), and the starter W-9 certification, which an owner or admin adds as signing templates in one click. Both are TEMPLATE PLACEHOLDERS for the client's lawyer to review (lawyer packet), in
// plain words, with no legal claim. The taxpayer ID is never a field here: the partner types it into the portal's vault form.

export const DOCUMENT_KINDS = ["agreement", "w9"] as const;
export type DocumentKind = (typeof DOCUMENT_KINDS)[number];
export const DOCUMENT_WORDS: Record<DocumentKind, string> = { agreement: "Partner agreement", w9: "W-9 tax form" };
// the starter templates: the agreement, the agreement without the pay clause (EN212), the W-9
export const STARTER_KINDS = ["agreement", "unpaid_agreement", "w9"] as const;
export type StarterKind = (typeof STARTER_KINDS)[number];
const STARTER_NAMES: Record<StarterKind, string> = {
  agreement: "Partner agreement (starter)",
  unpaid_agreement: "Partner agreement, no commission (starter)",
  w9: "W-9 tax form (starter)",
};

const MARK = "TEMPLATE - have your lawyer review this before you use it.";

export const STARTER_TEXT: Record<StarterKind, (program: string) => string> = {
  agreement: (program) =>
    [
      MARK,
      "",
      `This agreement is between ${program} and the partner who signs it (you). It says how you send business owners to ${program} and how you are paid for them.`,
      "",
      "1. Who you refer. You refer businesses whose owner asked to hear about funding for the business. You do not refer consumers.",
      "",
      `2. Consent. You refer an owner only after they agree that ${program} may contact them by email and phone. You never text an owner about funding, and you never send ${program} a Social Security, card or bank account number.`,
      "",
      `3. What you tell owners. You do not promise an owner that they will be approved, or any amount, rate or term. Only ${program} and its lenders decide those.`,
      "",
      `4. Commissions. ${program} tells you in writing how your commission is worked out. A commission is earned only when ${program} is paid its fee for a referral you sent, and is paid outside this app on the schedule ${program} sets. If a fee is refunded, the commission on it is taken back.`,
      "",
      `5. Before you are paid. ${program} pays commissions only after this agreement and your W-9 are signed.`,
      "",
      "6. Your own business. You work for yourself, not as an employee or agent of the other side, and you pay your own taxes and costs.",
      "",
      "7. Private information. You keep the details of the businesses you refer, and anything you learn about them from us, private.",
      "",
      "8. Ending. Either side can end this agreement by telling the other in writing. Commissions already earned are still paid.",
    ].join("\n"),
  unpaid_agreement: (program) =>
    [
      MARK,
      "",
      `This agreement is between ${program} and the partner who signs it (you). It says how you send business owners to ${program}.`,
      "",
      "1. Who you refer. You refer businesses whose owner asked to hear about funding for the business. You do not refer consumers.",
      "",
      `2. Consent. You refer an owner only after they agree that ${program} may contact them by email and phone. You never text an owner about funding, and you never send ${program} a Social Security, card or bank account number.`,
      "",
      `3. What you tell owners. You do not promise an owner that they will be approved, or any amount, rate or term. Only ${program} and its lenders decide those.`,
      "",
      `4. No payment. You refer businesses as a courtesy. ${program} does not pay you for referrals under this agreement. Any payment would need a new written agreement.`,
      "",
      "5. Your own business. You work for yourself, not as an employee or agent of the other side, and you pay your own costs.",
      "",
      "6. Private information. You keep the details of the businesses you refer, and anything you learn about them from us, private.",
      "",
      "7. Ending. Either side can end this agreement by telling the other in writing.",
    ].join("\n"),
  w9: (program) =>
    [
      MARK,
      "",
      `Substitute Form W-9: request for taxpayer identification number and certification, for ${program}.`,
      "",
      "Your taxpayer identification number (your SSN or EIN) is not printed on this form. You typed it into your partner portal, where it is stored encrypted. The number below means that number.",
      "",
      "Under penalties of perjury, I certify that:",
      "1. The taxpayer identification number I entered in the partner portal is my correct taxpayer identification number; and",
      "2. I am not subject to backup withholding because: (a) I am exempt from backup withholding, or (b) I have not been notified by the Internal Revenue Service (IRS) that I am subject to backup withholding as a result of a failure to report all interest or dividends, or (c) the IRS has notified me that I am no longer subject to backup withholding; and",
      "3. I am a U.S. citizen or other U.S. person; and",
      "4. The FATCA code(s) entered on this form (if any) indicating that I am exempt from FATCA reporting is correct.",
      "",
      "If the IRS has told you that you are currently subject to backup withholding, tick the box on the next page.",
    ].join("\n"),
};

// The signing page each document ends with: [label, kind, required]. Signature, name and date are filled by the signing itself.
type Row = [label: string, kind: Field["kind"], required: boolean];
const ROWS: Record<StarterKind, Row[]> = {
  agreement: [
    ["Partner business name", "text", true],
    ["Your title (optional)", "text", false],
    ["Your name", "name", true],
    ["Signature", "signature", true],
    ["Date signed", "date_signed", true],
  ],
  unpaid_agreement: [
    ["Partner business name", "text", true],
    ["Your title (optional)", "text", false],
    ["Your name", "name", true],
    ["Signature", "signature", true],
    ["Date signed", "date_signed", true],
  ],
  w9: [
    ["Name as shown on your income tax return", "text", true],
    ["Business name, if different (optional)", "text", false],
    ["Tax classification: individual, C corp, S corp, partnership, trust or LLC", "text", true],
    ["Exemption codes, if any (optional)", "text", false],
    ["Address (number, street, and apt. or suite)", "text", true],
    ["City, state and ZIP code", "text", true],
    ["Tick if the IRS told you that you are subject to backup withholding now", "checkbox", false],
    ["Your name", "name", true],
    ["Signature", "signature", true],
    ["Date signed", "date_signed", true],
  ],
};

const [W, H] = [612, 792];
const MARGIN = 72;
const BOX = 22;
const fifth = (n: number) => Math.round(n * 1e5) / 1e5;

/** A starter document: its template name and title, the PDF (the text, then a signing page) and the fields on that page for signer 1. */
export async function starterDocument(kind: StarterKind, program: string): Promise<{ name: string; title: string; bytes: Uint8Array; fields: Field[] }> {
  const title = DOCUMENT_WORDS[kind === "unpaid_agreement" ? "agreement" : kind];
  const doc = await PDFDocument.load(await textToPdf(title, STARTER_TEXT[kind](program), program), { updateMetadata: false });
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const page = doc.addPage([W, H]);
  page.drawText(`${title}: signing page`, { x: MARGIN, y: H - MARGIN, size: 14, font: bold, color: rgb(0, 0, 0) });
  page.drawText(MARK, { x: MARGIN, y: H - MARGIN - 20, size: 9, font: regular, color: rgb(0.3, 0.3, 0.3) });
  let top = MARGIN + 44; // from the top of the page
  const fields: Field[] = [];
  for (const [label, fieldKind, required] of ROWS[kind]) {
    const checkbox = fieldKind === "checkbox";
    // the label, wrapped to two lines at most at 9 pt
    const words = label.split(" ");
    const lines: string[] = [""];
    for (const word of words) {
      const next = lines.at(-1) ? `${lines.at(-1)} ${word}` : word;
      if (regular.widthOfTextAtSize(next, 9) > W - 2 * MARGIN - (checkbox ? 24 : 0)) lines.push(word);
      else lines[lines.length - 1] = next;
    }
    if (checkbox) {
      page.drawRectangle({ x: MARGIN, y: H - top - 14, width: 14, height: 14, borderColor: rgb(0.45, 0.45, 0.45), borderWidth: 0.75 });
      lines.forEach((line, i) => page.drawText(line, { x: MARGIN + 22, y: H - top - 10 - i * 11, size: 9, font: regular, color: rgb(0, 0, 0) }));
      fields.push({ signer_position: 1, kind: fieldKind, page: doc.getPageCount(), x: fifth(MARGIN / W), y: fifth(top / H), w: fifth(14 / W), h: fifth(14 / H), required, label, prefill: null, options: null });
      top += Math.max(14, lines.length * 11) + 16;
      continue;
    }
    lines.forEach((line, i) => page.drawText(line, { x: MARGIN, y: H - top - 9 - i * 11, size: 9, font: regular, color: rgb(0, 0, 0) }));
    top += lines.length * 11 + 4;
    const height = fieldKind === "signature" ? 36 : BOX; // the field fills the space above its line
    page.drawLine({ start: { x: MARGIN, y: H - top - height }, end: { x: W - MARGIN, y: H - top - height }, thickness: 0.75, color: rgb(0.45, 0.45, 0.45) });
    fields.push({ signer_position: 1, kind: fieldKind, page: doc.getPageCount(), x: fifth(MARGIN / W), y: fifth(top / H), w: fifth((W - 2 * MARGIN) / W), h: fifth(height / H), required, label, prefill: null, options: null });
    top += height + 16;
  }
  return { name: STARTER_NAMES[kind], title, bytes: await doc.save(), fields };
}

// ---------------------------------------------------------------- which template, and when to send again (Task 94c fix round 2)

type ProgramTemplates = { agreement_template_id: number | null; w9_template_id: number | null; unpaid_agreement_template_id: number | null };

/** The template a partner's document goes from, as partner_document_send picks it (EN212): the W-9, else the agreement with commission or,
 *  for a partner who earns none, without. Null when the program has none chosen. */
export function neededTemplate(kind: DocumentKind, earnsCommission: boolean, program: ProgramTemplates | null): number | null {
  if (!program) return null;
  if (kind === "w9") return program.w9_template_id;
  return earnsCommission ? program.agreement_template_id : program.unpaid_agreement_template_id;
}

// a request's states that are over without a signature
const CLOSED = ["declined", "voided", "expired", "paper_requested"];

/**
 * Whether staff may send a partner's document again (re-review R2): nothing sent yet; the last one closed unsigned; it went to another
 * person than the one who signs in now (the email changed); or the signed one is not the version now needed (signed without commission, and
 * the partner now earns it). An open one to the same person waits (Send again lives on the request; the database refuses a second, PD004).
 */
export function canSendAgain(
  request: { status: string; template_id: number | null; signerEmail: string | null; contactEmail?: string | null } | null,
  needed: number | null,
  currentEmail: string | null,
  needsTin = false, // fix round 1 (m4): a signed W-9 while the payout gate counts no taxpayer ID (the partner gives it while one is open)
): boolean {
  if (!request || CLOSED.includes(request.status)) return true;
  const other = (email: string | null | undefined) => !!currentEmail && (email ?? "").toLowerCase() !== currentEmail.toLowerCase();
  // Task 92-7 (C50): an open one waits when its contact's email now is the sign-in email, as partner_document_send decides (PD004), even
  // if it went to an earlier address of that contact
  if (request.status !== "signed") return other(request.contactEmail === undefined ? request.signerEmail : request.contactEmail);
  if (other(request.signerEmail) || needsTin) return true;
  return needed !== null && request.template_id !== needed;
}

/** An open request from another template than the one now needed (No to Yes): it must be voided before the new one can go (C51). Not
 *  when Send is offered anyway (it then voids the old one itself, fix round 1, m2). */
export const openOnOtherTemplate = (
  request: { status: string; template_id: number | null; signerEmail: string | null; contactEmail?: string | null } | null,
  needed: number | null,
  currentEmail: string | null,
): boolean =>
  !!request &&
  request.status !== "signed" &&
  !CLOSED.includes(request.status) &&
  needed !== null &&
  request.template_id !== needed &&
  !canSendAgain(request, needed, currentEmail);
