// Free-mail and ISP domains: never a domain block or a dedupe key (EN428 C9). The SQL list, private.free_mail_domains(), is the source;
// tests/unit/outreach/parity.test.ts keeps this copy equal to it through tests/fixtures/outreach/free-mail.json.
export const FREE_MAIL_DOMAINS: readonly string[] = [
  "gmail.com", "googlemail.com", "yahoo.com", "ymail.com", "aol.com", "outlook.com", "hotmail.com", "live.com", "msn.com", "icloud.com",
  "me.com", "mac.com", "comcast.net", "att.net", "sbcglobal.net", "bellsouth.net", "verizon.net", "cox.net", "charter.net", "earthlink.net",
  "proton.me", "protonmail.com", "gmx.com", "zohomail.com",
];

const LIST = new Set(FREE_MAIL_DOMAINS);

/** True for a free-mail or ISP domain in any case, with or without a trailing dot or a leading www. (as private.outreach_block_write reads it). */
export const isFreeMail = (domain: string): boolean => LIST.has(domain.trim().toLowerCase().replace(/\.+$/, "").replace(/^www\./, ""));
