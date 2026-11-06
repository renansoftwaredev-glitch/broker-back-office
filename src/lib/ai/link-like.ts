// Task R4c-2 review I2: the one detector for link-like text: a link with a scheme or "www.", a bare domain ("acmehvac.com/prep"), an email
// address or a phone number. The AI step refuses a text with any of them (FIXED_RULES forbid all four; nothing sends them unchecked), and
// Suggest reply masks the same email and phone shapes in what the AI reads (suggest.ts). Pure.
// ponytail: a missing space after a period ("fine.Thanks") reads as a domain and the text is refused; a handover is the safe side. Vanity
// numbers ("1-800-FLOWERS") and spelled digits pass: no detector reads them without refusing ordinary words.
import { fold } from "@/lib/proposals/modules";

/** A link with a scheme, or one starting "www." (every AI step refuses these). */
export const SCHEME_LINK = /https?:\/\/|\bwww\./i;
// Fix round 1 of R4c-1 (review I1): an email address, and a phone-like number (7 or more digits with + ( ) . - or single spaces between them).
// Global, for replace(); linkLike tests copies without the flag.
// Flakes-2 round 2 (C386, EN610): a match starts only where a run of address characters starts (the lookbehind), so a long run with no "@"
// is read once, not once per character (60,000 characters took 1.5 s). The repeat takes in an address glued right after another
// ("a@x.com,b@y.io"), which the old pattern found as a second match where the first ended: a replace masks the same characters.
const EMAIL_SHAPE = String.raw`[^\s@<>()]+@[^\s@<>()]+\.[a-z]{2,}`;
export const EMAIL = new RegExp(String.raw`(?<![^\s@<>()])${EMAIL_SHAPE}(?:${EMAIL_SHAPE})*`, "gi");
// separators include the dash family (U+2010–U+2015) that Word, Outlook and pasted signatures write (R4c-1 re-review f1)
export const PHONE = /\+?\(?\d(?:[().+\-‐-―]*\s?[().+\-‐-―]*\d){6,}\)?/g;
// Labels joined by dots, ending in a top-level label of 2 or more letters: "acmehvac.com", "help.acme.co.uk/pay". "a.m.", "e.g.", "Dr." and
// "2.5" are not (their last label is one letter, or digits, or there is none).
const DOMAIN = /(?<![\p{L}\p{N}@.-])(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}(?![\p{L}\p{N}-])/iu;
const EMAIL_ONE = new RegExp(EMAIL.source, "i");
const PHONE_ONE = new RegExp(PHONE.source);

export type LinkLike = "link" | "email" | "domain" | "phone";

// Re-review r1-6: the text folded first (NFKC: a fullwidth dot or at sign is a dot or an at sign), the ideographic dots read as dots, and a
// spelled-out "dot com" or "[at]" read as it is meant.
const plain = (text: string) =>
  fold(text)
    .replace(/[\u3002\uff61]/g, ".")
    .replace(/\s*[[(]\s*dot\s*[\])]\s*|\s+dot\s+(?=(?:com|net|org|io|co|us|biz|info|app)\b)/gi, ".")
    .replace(/\s*[[(]\s*at\s*[\])]\s*/gi, "@");

/** The first kind of link-like text found, or null. */
export function linkLike(raw: string): LinkLike | null {
  const text = plain(raw);
  if (SCHEME_LINK.test(text)) return "link";
  if (EMAIL_ONE.test(text)) return "email";
  if (DOMAIN.test(text)) return "domain";
  if (PHONE_ONE.test(text)) return "phone";
  return null;
}
