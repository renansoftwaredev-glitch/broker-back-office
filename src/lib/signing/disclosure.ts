import { createHash } from "node:crypto";

// What a signer is told before agreeing to electronic records (15 U.S.C. §7001(c)(1)(B)-(C), verified 2026-10-13; Task 84a brief rows 3-10).
// Pure, so the page, the routes and the tests share it. Consent is per document, and the signer's consent event keeps DISCLOSURE_VERSION and
// the SHA-256 of the exact lines shown. Any change to these words is a new version (§7001(c)(1)(D)): tests/unit/signing/disclosure.test.ts
// pins the text's hash, so a change fails there until the version moves up.

// Version 2 (Task 85a, row 21): a decline stops the document for everyone who signs it.
export const DISCLOSURE_VERSION = 2;

export function disclosureText(business: { name: string; replyTo: string }): string[] {
  const reply = business.replyTo.trim() ? `reply to ${business.replyTo.trim()}` : "reply to the email that brought you this link";
  return [
    "You can have this document on paper instead of signing it electronically.",
    `You can change your mind at any time before you sign by choosing "Ask for paper instead". There is no fee. ${business.name} will then send you the document on paper, and this link will stop working. Declining stops this document for everyone who signs it.`,
    "Your agreement covers this document only.",
    `To withdraw your agreement or to change the email address ${business.name} has for you, ${reply}.`,
    `After you sign, ${business.name} will give you a paper copy of the signed document free of charge if you ask for one.`,
    "You need a device with a current web browser, access to this email address, and a way to open and save PDF files.",
  ];
}

// Version 3 (Task F1-2f, C448): the portal's own text, for an application signed on the portal's step 5, which has no "Ask for paper instead"
// and no signer link to stop: the signer asks the business, by the email and phone the text names, for paper before signing, to withdraw
// or change the email, and for a paper copy after. Same meaning as version 2 otherwise. Version numbers are shared by the two texts, so a
// recorded version names one text: the next change to either takes the next free number.
export const PORTAL_DISCLOSURE_VERSION = 3;

export function portalDisclosureText(business: { name: string; email: string; phone: string }): string[] {
  const email = business.email.trim();
  const phone = business.phone.trim();
  // with neither (fix round 1, M2): a portal link may come by staff's Copy link, by any channel, so the text names none that may not exist
  const ask = email && phone ? `email ${email} or call ${phone}` : email ? `email ${email}` : phone ? `call ${phone}` : `contact ${business.name} the same way you got this link`;
  return [
    "You can have this application on paper instead of signing it electronically.",
    `You can change your mind at any time before you sign: do not sign here, and ${ask} to ask for paper instead. There is no fee. ${business.name} will then send you the application on paper.`,
    "Your agreement covers this application only.",
    `To withdraw your agreement or to change the email address ${business.name} has for you, ${ask}.`,
    `After you sign, ${business.name} will give you a paper copy of the signed application free of charge if you ask for one: ${ask}.`,
    `You need a device with a current web browser, access to the email address ${business.name} has for you, and a way to open and save PDF files.`,
  ];
}

// The hex SHA-256 of the lines as shown, one per line.
export const disclosureSha256 = (lines: string[]): string => createHash("sha256").update(lines.join("\n"), "utf8").digest("hex");

export const CONSENT_LINE = "I agree to use electronic records and signatures for this document, and I could open and read it above.";

// What the sender confirms a document is not (rows 14, 14b and 18; SG006). Plain words for the send form (Task 84b).
export const EXCLUDED_KINDS: string[] = [
  "a will, codicil or testamentary trust",
  "a trust",
  "power of attorney",
  "adoption, divorce or another family law matter",
  "a court order, notice or other official court document",
  "a notice that utility service (water, heat or power) will be cut off",
  "a notice of default, foreclosure, eviction or repossession on a primary home",
  "a notice that health or life insurance is cancelled",
  "a product recall or a notice of a material safety failure",
  "a document that must go with hazardous materials",
  "negotiable instrument (such as a check or a promissory note)",
  "needs a notary or witness",
];
