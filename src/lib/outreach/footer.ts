// Task R6c-3 (spec "Footer"; Ruling EN424, lawyer packet item 5): the last paragraph of every prospecting email. One renderer for the draft
// (R6b-1's structure, with the unsubscribe page's address and no token) and for the send (the message's own link), so the text the gate
// compares (private.send_gate's exact footer, carry C217) is written in one place. Pure: no server-only import.
import { randomBytes } from "node:crypto";
import { dayWords } from "@/lib/format";

export type FooterParts = {
  person: string; // the sender as From writes it: the mailbox's first and last name
  companyName: string; // company_name, "Trifecta" (EN424)
  postal: string; // the account's postal address (Settings → Sending)
  site: string; // the lead's website domain
  date: string; // the day we read that site, YYYY-MM-DD
  link: string; // the unsubscribe link
};

const ONE_LINE = /^[^\p{Cc}\u{2028}\u{2029}]+$/u;

/**
 * "{Person}, {company_name}, {postal address}. This is a sales email from {company_name}. Why you got it: we looked at {site} on {date}. Not
 * interested? Reply "stop" or use this link and we will not email you again: {link}." Throws FOOTER_PART for a part that is empty or not one
 * line, or a day that is not a calendar day.
 */
export function renderFooter(p: FooterParts): string {
  const parts = [p.person, p.companyName, p.postal, p.site, p.link];
  if (parts.some((part) => !ONE_LINE.test(part) || part.trim() !== part) || !/^\d{4}-\d{2}-\d{2}$/.test(p.date)) throw new Error("FOOTER_PART");
  return (
    `${p.person}, ${p.companyName}, ${p.postal}. This is a sales email from ${p.companyName}. Why you got it: we looked at ${p.site} on ` +
    `${dayWords(p.date)}. Not interested? Reply "stop" or use this link and we will not email you again: ${p.link}.`
  );
}

/** A new unsubscribe token: 32 random bytes, base64url (43 characters, never a dot, so it never reads as a marketing link's token). */
export const newUnsubscribeToken = (): string => randomBytes(32).toString("base64url");
