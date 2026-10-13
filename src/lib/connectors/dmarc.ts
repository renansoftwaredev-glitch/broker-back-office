// The DMARC check on the Resend card (engine Task 58): a From domain outside the verified domain's organizational domain does not align
// (RFC 7489 relaxed alignment), and a DMARC policy of reject or quarantine then tells inboxes to refuse or bin the mail (the failure GHL
// documents, research section 3). One TXT lookup of _dmarc.<organizational domain of the From domain>; no record or p=none: no warning.
import "server-only";
import { Resolver } from "node:dns/promises";

// ponytail: a short list of two-part public suffixes instead of the Public Suffix List; a From under any other such suffix (e.g. *.gov.br
// beyond these) reads one level too high and can only miss a warning. Use the PSL if clients there need it.
const TWO_PART = /^(co|com|net|org|gov|edu|ac)\.[a-z]{2}$/;

/** The organizational domain: the registered name under its public suffix ("a.b.example.com" → "example.com", "x.shop.co.uk" → "shop.co.uk"). */
export function organizationalDomain(host: string): string {
  const labels = host.trim().toLowerCase().replace(/\.$/, "").split(".");
  const take = labels.length >= 3 && TWO_PART.test(labels.slice(-2).join(".")) ? 3 : 2;
  return labels.slice(-take).join(".");
}

/** The warning when the From domain's DMARC policy refuses mail that does not align with the verified domain; null otherwise. */
export function dmarcProblem(fromDomain: string, verifiedDomain: string, txt: string[] | null): string | null {
  if (organizationalDomain(fromDomain) === organizationalDomain(verifiedDomain)) return null;
  const record = (txt ?? []).find((t) => /^\s*v\s*=\s*dmarc1\s*(;|$)/i.test(t));
  const policy = record
    ?.split(";")
    .map((tag) => tag.split("=").map((part) => part.trim().toLowerCase()))
    .find(([name]) => name === "p")?.[1];
  if (policy !== "reject" && policy !== "quarantine") return null;
  return `Your domain tells inboxes to refuse mail that does not match it. Send from ${verifiedDomain}, or set DMARC to p=none while you test.`;
}

// Names that never resolve (RFC 2606, RFC 6761): no lookup leaves for them.
const RESERVED = /\.(test|example|invalid|localhost)$/i;

/** The TXT records of _dmarc.<organizational domain>, each joined from its parts; null when there are none or the lookup fails (2 s). */
export async function dmarcRecords(domain: string): Promise<string[] | null> {
  const host = `_dmarc.${organizationalDomain(domain)}`;
  if (RESERVED.test(host)) return null;
  try {
    const resolver = new Resolver({ timeout: 2_000, tries: 1 });
    return (await resolver.resolveTxt(host)).map((parts) => parts.join(""));
  } catch {
    return null; // no record (ENOTFOUND, ENODATA) or no answer: no warning, never a refusal
  }
}
