// The client portal's pure pieces (Task F1-5a, funding spec §13.2): whether a link asks the client anything, and the closing line's count
// of the documents received (counts only: the link never reads a document back, FS §7). Client-safe: the page's client part imports it,
// and it imports only the page's own words.
import { LINK_COPY } from "./link-copy";

/**
 * A link with nothing to show the client: no document, condition or authorization it can see, no offer on it, and no application step or
 * identity numbers asked (F1-4 draws those). Such a link (an older staff link a continue email can land on) says so (EN673 (6), m-8).
 */
export function nothingAsked(
  link: { documents: readonly unknown[]; authorizations: readonly unknown[]; offers: readonly unknown[] },
  portal: { application: { asked: boolean }; details: { asked: boolean } },
): boolean {
  return link.documents.length === 0 && link.authorizations.length === 0 && link.offers.length === 0 && !portal.application.asked && !portal.details.asked;
}

/** The closing line's count: how many of the link's documents reached us, never which; null before the first one. */
export function receivedLine(received: number, total: number): string | null {
  if (received <= 0 || total <= 0) return null;
  const head = total === 1 ? LINK_COPY.receivedOne : received >= total ? LINK_COPY.receivedAll : LINK_COPY.receivedSome;
  const said = head.replace("{received}", String(received)).replace("{total}", String(total));
  return `${said}; ${received === 1 ? LINK_COPY.notShownOne : LINK_COPY.notShownMany}`;
}
