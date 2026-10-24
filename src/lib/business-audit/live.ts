// The gaps read from Google's live data (Audit Task 9; spec §5.6, §5.7, §5.10, §7). Pure. They are computed each time the data is shown and
// written nowhere: a LiveFinding has no evidence and no shape a writer takes (DraftFinding needs evidence), so it cannot be stored.
import { type CheckKey, FINDINGS, type FindingKey } from "./checks";

// A listing as Places answers it, the fields the audit reads (refresh §T9 masks). Shown live, never kept.
export type PlaceLive = {
  id: string;
  name: string;
  address: string | null;
  status: string | null; // businessStatus: OPERATIONAL, CLOSED_TEMPORARILY, CLOSED_PERMANENTLY
  rating: number | null;
  reviews: number | null; // userRatingCount
  hours: boolean; // regularOpeningHours is listed
  website: string | null;
  phone: string | null;
  mapsUrl: string | null;
  type: string | null;
};
export type LiveFinding = { key: FindingKey; check_key: CheckKey; severity: number; sentence: string; need: string | null };

// [A] spec §5.10: the prospect is compared with the 3 nearby places Google lists, and only when it lists 3.
export const NEARBY_COUNT = 3;

/** A US phone number as its 10 digits (a leading 1 dropped), or null for anything shorter or longer. */
export function phoneKey(text: string): string | null {
  const digits = text.replace(/\D/g, "");
  const ten = digits.length === 11 && digits.startsWith("1") ? digits.slice(1) : digits;
  return ten.length === 10 ? ten : null;
}

const live = (key: FindingKey, sentence: string): LiveFinding => ({ key, check_key: FINDINGS[key].check, severity: FINDINGS[key].severity, sentence, need: FINDINGS[key].need });

/** The live gaps of a listing: no hours, no website, a phone other than the site's, not open, and fewer reviews than each nearby place. */
export function liveFindings(place: PlaceLive | null, nearby: PlaceLive[], site: { url: string; phones: string[] }, term: string): LiveFinding[] {
  if (!place) return [];
  const out: LiveFinding[] = [];
  if (place.status === "CLOSED_TEMPORARILY" || place.status === "CLOSED_PERMANENTLY") {
    out.push(live("profile_not_operational", `Your listing is marked ${place.status === "CLOSED_TEMPORARILY" ? "temporarily closed" : "closed"} on Google Maps now.`));
  }
  if (!place.hours) out.push(live("profile_no_hours", "Your listing shows no opening hours on Google Maps now."));
  if (!place.website) out.push(live("profile_no_website", "Your listing shows no website on Google Maps now."));
  const listed = place.phone ? phoneKey(place.phone) : null;
  const onSite = site.phones.map(phoneKey).filter((p): p is string => p !== null);
  if (listed && onSite.length > 0 && !onSite.includes(listed)) {
    out.push(live("profile_phone_mismatch", "Your listing shows a phone number your site does not, on Google Maps now."));
  }
  const counted = nearby.slice(0, NEARBY_COUNT);
  if (place.reviews !== null && counted.length === NEARBY_COUNT && counted.every((n) => n.reviews !== null && n.reviews > place.reviews!)) {
    out.push(live("reviews_fewer_than_nearby", `Your listing has fewer reviews than each of the ${NEARBY_COUNT} nearby places Google lists for "${term}", on Google Maps now.`));
  }
  return out;
}
